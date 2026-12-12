package com.horrorpond.ingestion.application;

import com.horrorpond.ingestion.client.IngestionProperties;
import com.horrorpond.ingestion.client.Sleeper;
import com.horrorpond.ingestion.client.SteamRateLimitedException;
import com.horrorpond.ingestion.client.SteamSearchList;
import com.horrorpond.ingestion.client.SteamSpyClient;
import com.horrorpond.ingestion.client.SteamStoreClient;
import com.horrorpond.ingestion.domain.DiscoveredBy;
import com.horrorpond.ingestion.domain.JobType;
import com.horrorpond.ingestion.domain.TriggerType;
import com.horrorpond.ingestion.repository.SteamAppSeedRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.function.Supplier;

/**
 * 공포게임 appid 중 seed에 없는 것만 추가한다. 기존 seed는 삭제하지 않는다.
 * <ul>
 *   <li>SteamSpy Horror 태그 목록: 전체 목록이지만 갱신이 느려 신작이 몇 달 늦게 들어온다</li>
 *   <li>Steam 스토어 검색: 최신 출시작과 인기 출시 예정작을 바로 잡는다</li>
 * </ul>
 * 한 출처가 실패해도 나머지는 저장하고, 실패 내용은 job 결과에 남긴다.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class DiscoveryService {

    private static final int CHUNK_SIZE = 500;
    static final int SEARCH_PAGE_SIZE = 100;
    /**
     * Horror 태그 게임 전체를 최신 출시순으로 매일 훑는다 (약 1.5만 개 = 150페이지, 1.5s 간격이라 4분 안팎).
     * SteamSpy 태그 목록은 2025년 이후 게임이 많이 빠져 있어, Steam 검색이 실질적인 전체 목록이다. 이 값은 안전 상한
     */
    static final int HORROR_SEARCH_LIMIT = 20_000;
    /** 출시 예정작은 자동 노출되므로 인기 상위만 받는다 (전체는 2천 개가 넘고 대부분 무명) */
    static final int UPCOMING_LIMIT = 200;

    private final SteamSpyClient steamSpyClient;
    private final SteamStoreClient storeClient;
    private final SteamAppSeedRepository seedRepository;
    private final DiscoveryWriter writer;
    private final IngestionJobRecorder jobRecorder;
    private final IngestionProperties properties;
    private final Sleeper sleeper;

    public Long run(TriggerType trigger) {
        Long jobId = jobRecorder.start(JobType.DISCOVERY, trigger);
        try {
            Set<Integer> existing = new HashSet<>(seedRepository.findAllAppids());
            List<String> failures = new ArrayList<>();
            int added = 0;
            // 검색을 먼저: 같은 appid가 양쪽에 있으면 신작 우선순위를 받도록 STEAM_SEARCH로 들어간다
            // 목록마다 따로 실패를 기록한다 (출시 예정 목록이 실패해도 받은 최신 출시작은 저장)
            added += discover("Steam search " + SteamSearchList.NEW_RELEASES, DiscoveredBy.STEAM_SEARCH,
                    () -> searchPages(SteamSearchList.NEW_RELEASES, HORROR_SEARCH_LIMIT), existing, failures);
            added += discover("Steam search " + SteamSearchList.POPULAR_UPCOMING, DiscoveredBy.STEAM_SEARCH,
                    () -> searchPages(SteamSearchList.POPULAR_UPCOMING, UPCOMING_LIMIT), existing, failures);
            added += discover("SteamSpy", DiscoveredBy.STEAMSPY_TAG, steamSpyClient::fetchHorrorAppIds, existing,
                    failures);
            if (failures.isEmpty()) {
                jobRecorder.succeed(jobId, added, 0);
            } else {
                jobRecorder.fail(jobId, "added=" + added + ", " + String.join("; ", failures));
            }
        } catch (RuntimeException e) {
            log.error("Discovery failed", e);
            jobRecorder.fail(jobId, IngestionJobRecorder.describe(e));
        }
        return jobId;
    }

    private int discover(String source, DiscoveredBy by, Supplier<Set<Integer>> fetch, Set<Integer> existing,
                         List<String> failures) {
        Set<Integer> discovered;
        try {
            discovered = fetch.get();
        } catch (RuntimeException e) {
            log.warn("Discovery from {} failed", source, e);
            failures.add(source + ": " + IngestionJobRecorder.describe(e));
            return 0;
        }
        List<Integer> newAppids = discovered.stream()
                .filter(appid -> !existing.contains(appid))
                .sorted()
                .toList();
        for (int from = 0; from < newAppids.size(); from += CHUNK_SIZE) {
            writer.insertSeeds(newAppids.subList(from, Math.min(from + CHUNK_SIZE, newAppids.size())), by);
        }
        existing.addAll(newAppids);
        log.info("Discovery from {} finished: discovered={}, new={}", source, discovered.size(), newAppids.size());
        return newAppids.size();
    }

    Set<Integer> searchPages(SteamSearchList list, int limit) {
        Set<Integer> appids = new LinkedHashSet<>();
        for (int start = 0; start < limit; start += SEARCH_PAGE_SIZE) {
            List<Integer> page;
            try {
                page = fetchPageWaitingOnRateLimit(list, start);
            } catch (RuntimeException e) {
                if (appids.isEmpty()) {
                    throw e; // 첫 페이지부터 실패하면 그 목록의 실패로 기록한다
                }
                // 긴 목록 중간에서 실패하면 받은 데까지 쓰고, 나머지는 다음 날 다시 훑는다
                log.warn("Steam search {} stopped at start={}: {}", list, start, e.getMessage());
                break;
            }
            appids.addAll(page);
            if (page.size() < SEARCH_PAGE_SIZE) {
                break;
            }
        }
        return appids;
    }

    /**
     * 429/403을 받으면 다른 단계처럼 rate-limit-wait(60s)만큼 쉬고 같은 페이지를 다시 받는다.
     * max-consecutive-rate-limits번 연속이면 포기하고 예외를 그대로 던진다.
     */
    private List<Integer> fetchPageWaitingOnRateLimit(SteamSearchList list, int start) {
        int rateLimits = 0;
        while (true) {
            try {
                return storeClient.fetchHorrorSearchPage(list, start, SEARCH_PAGE_SIZE);
            } catch (SteamRateLimitedException e) {
                rateLimits++;
                if (rateLimits >= properties.maxConsecutiveRateLimits()) {
                    throw e;
                }
                log.warn("Steam search {} rate limited at start={} (status={}), waiting {}", list, start,
                        e.getStatusCode(), properties.rateLimitWait());
                sleeper.sleep(properties.rateLimitWait());
            }
        }
    }
}
