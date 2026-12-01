package com.horrorpond.curation.application;

import com.horrorpond.catalog.domain.Game;
import com.horrorpond.catalog.repository.GameRepository;
import com.horrorpond.common.domain.DomainValidationException;
import com.horrorpond.common.domain.Language;
import com.horrorpond.common.error.NotFoundException;
import com.horrorpond.curation.domain.DailyPickCandidate;
import com.horrorpond.curation.repository.CuratedGameSort;
import com.horrorpond.curation.repository.DailyPickCandidateRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Random;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * "오늘의 게임". 오늘(한국) 날짜에 고정한 후보가 있으면 그 게임, 없으면 후보와 주인장 게임(추천·후기·주인장 영상)을 섞어
 * 하루 단위로 무작위로 고른다(후보는 CANDIDATE_WEIGHT배 자주, 이틀 연속 같은 게임은 피함).
 * 공개 사이트에 보이지 않는 게임(노출 규칙 미충족·성인)은 건너뛴다.
 */
@Service
@RequiredArgsConstructor
public class DailyPickService {

    /** 무작위로 고를 주인장 게임(추천·후기·주인장 영상) 수 */
    private static final int KEEPER_POOL = 100;
    /** 후보(개발사 제공 등)는 주인장 게임보다 이만큼 자주 뽑힌다 */
    static final int CANDIDATE_WEIGHT = 5;
    /** 연속 방지를 계산할 때 거슬러 올라가는 날 수 (그보다 앞은 결과에 영향이 없다) */
    private static final int CHAIN_DAYS = 30;

    private final DailyPickCandidateRepository candidateRepository;
    private final GameRepository gameRepository;
    private final PublicGameQueryService publicGameQueryService;
    private final ExposurePolicy exposurePolicy;

    @Transactional(readOnly = true)
    public Optional<DailyPickResponse> today(Language language) {
        LocalDate today = exposurePolicy.today();
        List<DailyPickCandidate> candidates = candidateRepository.findAllByOrderByIdAsc();
        Map<Long, Game> games = gameRepository.findAllById(candidates.stream().map(DailyPickCandidate::getGameId).toList())
                .stream().collect(Collectors.toMap(Game::getId, Function.identity()));
        List<DailyPickCandidate> showable = candidates.stream()
                .filter(c -> isShowable(games.get(c.getGameId())))
                .toList();

        // 1) 오늘 날짜로 고정한 후보
        Optional<DailyPickCandidate> fixed = showable.stream().filter(c -> today.equals(c.getFeaturedOn())).findFirst();
        if (fixed.isPresent()) {
            return candidateResponse(fixed.get(), today, language);
        }

        // 2) 날짜 고정이 없으면 후보 + 주인장 추천·후기·영상 게임 중에서 하루 단위 무작위 (후보는 가중치를 더 준다)
        Map<String, DailyPickCandidate> candidateBySlug = new LinkedHashMap<>();
        showable.stream().filter(c -> c.rotatesOn(today))
                .forEach(c -> candidateBySlug.put(games.get(c.getGameId()).getSlug(), c));
        Set<String> allCandidateSlugs = candidates.stream()
                .map(c -> games.get(c.getGameId())).filter(Objects::nonNull)
                .map(Game::getSlug).collect(Collectors.toSet());
        Map<String, GameSummaryResponse> keeperBySlug = new LinkedHashMap<>();
        publicGameQueryService.list(null, null, null, null, false, false, true, false, CuratedGameSort.LATEST,
                        language, PageRequest.of(0, KEEPER_POOL)).getContent().stream()
                .filter(game -> !game.adult() && !allCandidateSlugs.contains(game.slug()))
                .forEach(game -> keeperBySlug.put(game.slug(), game));

        List<WeightedSlug> pool = new ArrayList<>();
        candidateBySlug.keySet().forEach(slug -> pool.add(new WeightedSlug(slug, CANDIDATE_WEIGHT)));
        keeperBySlug.keySet().forEach(slug -> pool.add(new WeightedSlug(slug, 1)));
        Optional<String> chosen = chooseForDay(pool, today);
        if (chosen.isEmpty()) {
            return Optional.empty();
        }
        DailyPickCandidate candidate = candidateBySlug.get(chosen.get());
        if (candidate != null) {
            return candidateResponse(candidate, today, language);
        }
        GameSummaryResponse game = keeperBySlug.get(chosen.get());
        return Optional.of(new DailyPickResponse(today, DailyPickResponse.Source.PICK, game.oneLiner(), false, game));
    }

    private Optional<DailyPickResponse> candidateResponse(DailyPickCandidate candidate, LocalDate today,
                                                          Language language) {
        return summary(candidate.getGameId(), language).map(game -> new DailyPickResponse(today,
                DailyPickResponse.Source.CANDIDATE, language.pick(candidate.getIntro(), candidate.getIntroEn()),
                candidate.isSponsored(), game));
    }

    /**
     * 날짜마다 같은 결과가 나오는 가중치 무작위 선택 (하루 동안은 바뀌지 않는다).
     * 어제와 같은 게임이 나오면 다음 게임으로 넘겨 이틀 연속 같은 게임은 피한다(후보가 2개 이상일 때).
     */
    static Optional<String> chooseForDay(List<WeightedSlug> pool, LocalDate day) {
        if (pool.isEmpty()) {
            return Optional.empty();
        }
        List<WeightedSlug> ordered = pool.stream().sorted(Comparator.comparing(WeightedSlug::slug)).toList();
        // 어제 "실제로 보인" 게임과 비교해야 하므로 며칠 전부터 같은 규칙으로 차례로 계산한다
        int shown = weightedIndex(ordered, day.minusDays(CHAIN_DAYS));
        for (LocalDate d = day.minusDays(CHAIN_DAYS - 1); !d.isAfter(day); d = d.plusDays(1)) {
            int next = weightedIndex(ordered, d);
            shown = ordered.size() > 1 && next == shown ? (next + 1) % ordered.size() : next;
        }
        return Optional.of(ordered.get(shown).slug());
    }

    private static int weightedIndex(List<WeightedSlug> ordered, LocalDate day) {
        int total = ordered.stream().mapToInt(WeightedSlug::weight).sum();
        int ticket = new Random(day.toEpochDay() * 2654435761L).nextInt(total);
        for (int i = 0; i < ordered.size(); i++) {
            ticket -= ordered.get(i).weight();
            if (ticket < 0) {
                return i;
            }
        }
        return ordered.size() - 1;
    }

    record WeightedSlug(String slug, int weight) {
    }

    /** 관리 화면: 모든 후보와 공개 여부 */
    @Transactional(readOnly = true)
    public List<AdminDailyPickResponse> candidates() {
        List<DailyPickCandidate> candidates = candidateRepository.findAllByOrderByIdAsc();
        Map<Long, Game> games = gameRepository.findAllById(candidates.stream().map(DailyPickCandidate::getGameId).toList())
                .stream().collect(Collectors.toMap(Game::getId, Function.identity()));
        return candidates.stream().map(c -> {
            Game game = games.get(c.getGameId());
            return new AdminDailyPickResponse(c.getGameId(), game == null ? null : game.getTitle(),
                    game == null ? null : game.getSlug(), c.getIntro(), c.getIntroEn(), c.isSponsored(),
                    c.getFeaturedOn(), isShowable(game));
        }).toList();
    }

    /**
     * 후보로 저장(없으면 추가, 있으면 수정). 같은 날짜에 다른 게임이 고정돼 있으면 400.
     */
    @Transactional
    public AdminDailyPickResponse save(Long gameId, String intro, String introEn, boolean sponsored,
                                       LocalDate featuredOn) {
        Game game = gameRepository.findById(gameId)
                .orElseThrow(() -> new NotFoundException("Game not found: " + gameId));
        if (featuredOn != null) {
            candidateRepository.findByFeaturedOn(featuredOn)
                    .filter(other -> !other.getGameId().equals(gameId))
                    .ifPresent(other -> {
                        throw new DomainValidationException("Another game is already featured on " + featuredOn);
                    });
        }
        DailyPickCandidate candidate = candidateRepository.findByGameId(gameId)
                .map(existing -> {
                    existing.change(intro, introEn, sponsored, featuredOn);
                    return existing;
                })
                .orElseGet(() -> candidateRepository.save(
                        DailyPickCandidate.create(gameId, intro, introEn, sponsored, featuredOn)));
        return new AdminDailyPickResponse(gameId, game.getTitle(), game.getSlug(), candidate.getIntro(),
                candidate.getIntroEn(), candidate.isSponsored(), candidate.getFeaturedOn(), isShowable(game));
    }

    @Transactional
    public void remove(Long gameId) {
        candidateRepository.findByGameId(gameId).ifPresent(candidateRepository::delete);
    }

    private boolean isShowable(Game game) {
        return game != null && !game.isAdult() && exposurePolicy.isVisible(game);
    }

    private Optional<GameSummaryResponse> summary(Long gameId, Language language) {
        return publicGameQueryService.summary(gameId, language);
    }

    /**
     * @param source CANDIDATE(큐레이터가 고른 후보) | PICK(주인장 게임에서 무작위로 고름)
     * @param intro  한 줄 소개 (PICK이면 추천·후기 글의 한 줄 평, 영상만 있는 게임이면 null)
     */
    public record DailyPickResponse(LocalDate date, Source source, String intro, boolean sponsored,
                                    GameSummaryResponse game) {

        public enum Source { CANDIDATE, PICK }
    }

    /**
     * @param showable 지금 공개 사이트에 보일 수 있는지 (아니면 메인에 나오지 않는다: 공개 버튼 필요)
     */
    public record AdminDailyPickResponse(Long gameId, String title, String slug, String intro, String introEn,
                                         boolean sponsored, LocalDate featuredOn, boolean showable) {
    }
}
