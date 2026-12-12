package com.horrorpond.ingestion.application;

import com.horrorpond.ingestion.client.IngestionProperties;
import com.horrorpond.ingestion.client.SteamRateLimitedException;
import com.horrorpond.ingestion.client.SteamSearchList;
import com.horrorpond.ingestion.client.SteamSpyClient;
import com.horrorpond.ingestion.client.SteamStoreClient;
import com.horrorpond.ingestion.client.SteamTransientException;
import com.horrorpond.ingestion.repository.SteamAppSeedRepository;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class DiscoverySearchTest {

    private final SteamStoreClient storeClient = mock(SteamStoreClient.class);
    private final List<Duration> sleeps = new ArrayList<>();
    private final IngestionProperties properties = new IngestionProperties(
            "https://store.test", "https://spy.test", Duration.ofMillis(1500), Duration.ofSeconds(1),
            Duration.ofSeconds(60), 3,
            Duration.ofHours(2),
            new IngestionProperties.Enrichment(1200, Duration.ofDays(7), Duration.ofDays(1), 3, 14, 3, 150),
            new IngestionProperties.Metrics(0, 30, 10),
            new IngestionProperties.Itch("https://itch.test", Duration.ofSeconds(2), 0, 500, 0, Duration.ofDays(7),
                    Duration.ofDays(1), 3),
            new IngestionProperties.Scheduler(false, "-", "UTC"),
            new IngestionProperties.ReleaseCheck(false, "-", "UTC", 60, Duration.ofMinutes(15)));
    private final DiscoveryService service = new DiscoveryService(mock(SteamSpyClient.class), storeClient,
            mock(SteamAppSeedRepository.class), mock(DiscoveryWriter.class), mock(IngestionJobRecorder.class),
            properties, sleeps::add);

    @Test
    void walksWholeHorrorListUntilShortPage() {
        when(storeClient.fetchHorrorSearchPage(eq(SteamSearchList.NEW_RELEASES), anyInt(), eq(100)))
                .thenAnswer(inv -> {
                    int start = inv.getArgument(1);
                    return start < 300 ? ids(start, 100) : ids(start, 40);
                });
        when(storeClient.fetchHorrorSearchPage(eq(SteamSearchList.POPULAR_UPCOMING), anyInt(), eq(100)))
                .thenReturn(List.of());

        assertThat(service.searchPages(SteamSearchList.NEW_RELEASES, DiscoveryService.HORROR_SEARCH_LIMIT)).hasSize(340);
    }

    @Test
    void keepsPagesReceivedBeforeAFailureInTheMiddle() {
        when(storeClient.fetchHorrorSearchPage(eq(SteamSearchList.NEW_RELEASES), anyInt(), eq(100)))
                .thenAnswer(inv -> {
                    int start = inv.getArgument(1);
                    if (start == 200) {
                        throw new SteamTransientException("search responded 502");
                    }
                    return ids(start, 100);
                });

        assertThat(service.searchPages(SteamSearchList.NEW_RELEASES, DiscoveryService.HORROR_SEARCH_LIMIT)).hasSize(200);
    }

    @Test
    void failureOnFirstPageStillFailsTheSource() {
        when(storeClient.fetchHorrorSearchPage(eq(SteamSearchList.NEW_RELEASES), eq(0), eq(100)))
                .thenThrow(new SteamTransientException("search responded 502"));

        assertThatThrownBy(() -> service.searchPages(SteamSearchList.NEW_RELEASES, DiscoveryService.HORROR_SEARCH_LIMIT))
                .isInstanceOf(SteamTransientException.class);
    }

    @Test
    void waitsAndRetriesTheSamePageWhenRateLimited() {
        int[] calls = {0};
        when(storeClient.fetchHorrorSearchPage(eq(SteamSearchList.POPULAR_UPCOMING), eq(0), eq(100)))
                .thenAnswer(inv -> {
                    if (calls[0]++ == 0) {
                        throw new SteamRateLimitedException(0, 429);
                    }
                    return ids(0, 30);
                });

        assertThat(service.searchPages(SteamSearchList.POPULAR_UPCOMING, DiscoveryService.UPCOMING_LIMIT)).hasSize(30);
        assertThat(sleeps).containsExactly(Duration.ofSeconds(60));
    }

    @Test
    void givesUpAfterConsecutiveRateLimits() {
        when(storeClient.fetchHorrorSearchPage(eq(SteamSearchList.POPULAR_UPCOMING), eq(0), eq(100)))
                .thenThrow(new SteamRateLimitedException(0, 429));

        assertThatThrownBy(() -> service.searchPages(SteamSearchList.POPULAR_UPCOMING, DiscoveryService.UPCOMING_LIMIT))
                .isInstanceOf(SteamRateLimitedException.class);
        assertThat(sleeps).hasSize(2);
    }

    private static List<Integer> ids(int start, int count) {
        return IntStream.range(start, start + count).map(i -> 1_000_000 + i).boxed().toList();
    }
}
