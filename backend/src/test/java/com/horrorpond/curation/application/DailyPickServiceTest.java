package com.horrorpond.curation.application;

import com.horrorpond.curation.application.DailyPickService.WeightedSlug;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class DailyPickServiceTest {

    private static final LocalDate START = LocalDate.of(2026, 12, 1);

    @Test
    void sameDayAlwaysGivesTheSameGame() {
        List<WeightedSlug> pool = List.of(new WeightedSlug("a", 1), new WeightedSlug("b", 1), new WeightedSlug("c", 1));
        assertThat(DailyPickService.chooseForDay(pool, START)).isEqualTo(DailyPickService.chooseForDay(pool, START));
        // 등록 순서가 바뀌어도 같은 날이면 같은 게임
        assertThat(DailyPickService.chooseForDay(List.of(pool.get(2), pool.get(0), pool.get(1)), START))
                .isEqualTo(DailyPickService.chooseForDay(pool, START));
    }

    @Test
    void neverTheSameGameTwoDaysInARowAndCandidatesComeMoreOften() {
        List<WeightedSlug> pool = new java.util.ArrayList<>();
        pool.add(new WeightedSlug("candidate", DailyPickService.CANDIDATE_WEIGHT));
        for (int i = 0; i < 20; i++) {
            pool.add(new WeightedSlug("keeper-" + i, 1));
        }
        Map<String, Integer> counts = new HashMap<>();
        String yesterday = null;
        for (int d = 0; d < 400; d++) {
            String chosen = DailyPickService.chooseForDay(pool, START.plusDays(d)).orElseThrow();
            assertThat(chosen).isNotEqualTo(yesterday);
            counts.merge(chosen, 1, Integer::sum);
            yesterday = chosen;
        }
        // 후보는 주인장 게임 하나보다 훨씬 자주 나온다 (가중치 5 vs 1)
        int keeperAverage = counts.entrySet().stream().filter(e -> e.getKey().startsWith("keeper"))
                .mapToInt(Map.Entry::getValue).sum() / 20;
        assertThat(counts.getOrDefault("candidate", 0)).isGreaterThan(keeperAverage * 2);
        assertThat(counts).hasSizeGreaterThan(15);
    }

    @Test
    void emptyAndSinglePools() {
        assertThat(DailyPickService.chooseForDay(List.of(), START)).isEmpty();
        assertThat(DailyPickService.chooseForDay(List.of(new WeightedSlug("only", 1)), START)).contains("only");
    }
}
