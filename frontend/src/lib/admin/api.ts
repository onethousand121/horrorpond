import "server-only";

import { redirect } from "next/navigation";
import type { EndingType, ErrorResponse, PageResponse } from "../types";
import { requireAdminKey } from "./session";
import type { AdminArticle, AdminGame, AdminGameDetail, GameStatus, TrendingOverride } from "./types";

export class AdminApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "AdminApiError";
  }
}

function apiBaseUrl(): string {
  const base = process.env.API_BASE_URL;
  if (!base) {
    throw new Error("API_BASE_URL is not set (see frontend/.env.example)");
  }
  return base.replace(/\/+$/, "");
}

/** 키 확인용. 로그인 액션에서만 쓴다. */
export async function isValidAdminKey(key: string): Promise<boolean> {
  const res = await fetch(`${apiBaseUrl()}/api/admin/games?size=1`, {
    headers: { "X-Admin-Key": key, Accept: "application/json" },
    cache: "no-store",
  });
  return res.ok;
}

/**
 * 관리자 API 호출. 캐시하지 않는다. 키가 틀리면(403) 로그인 화면으로 보낸다.
 * 그 외 오류는 백엔드 ErrorResponse.message를 담아 throw한다.
 */
async function adminFetch<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const key = await requireAdminKey();
  const res = await fetch(`${apiBaseUrl()}${path}`, {
    method: init.method ?? "GET",
    headers: {
      "X-Admin-Key": key,
      Accept: "application/json",
      ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: "no-store",
  });
  if (res.status === 401 || res.status === 403) {
    redirect("/admin/login?expired=1");
  }
  if (!res.ok) {
    const error = (await res.json().catch(() => null)) as ErrorResponse | null;
    throw new AdminApiError(res.status, error?.message ?? `API ${res.status} ${path}`);
  }
  // 본문 없는 응답(204, 예: 오늘의 게임 후보 빼기)
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export interface SearchAdminGamesParams {
  status?: GameStatus;
  q?: string;
  page?: number;
  size?: number;
}

export function searchAdminGames(params: SearchAdminGamesParams): Promise<PageResponse<AdminGame>> {
  const query = new URLSearchParams();
  if (params.status) query.set("status", params.status);
  if (params.q) query.set("q", params.q);
  query.set("page", String(params.page ?? 0));
  query.set("size", String(params.size ?? 30));
  return adminFetch(`/api/admin/games?${query}`);
}

/** 없는 게임이면 null */
export async function getAdminGame(id: number): Promise<AdminGameDetail | null> {
  try {
    return await adminFetch<AdminGameDetail>(`/api/admin/games/${id}`);
  } catch (e) {
    if (e instanceof AdminApiError && e.status === 404) return null;
    throw e;
  }
}

export function updateCuration(id: number, body: { slug: string; genreSlugs: string[]; coop?: boolean }) {
  return adminFetch<AdminGame>(`/api/admin/games/${id}/curation`, { method: "PUT", body });
}

/** 추천 내리기: 글은 초안으로 남는다 */
export function unpublishArticle(id: number): Promise<AdminGame> {
  return adminFetch<AdminGame>(`/api/admin/games/${id}/article/unpublish`, { method: "POST" });
}

/** 추천 글 삭제 */
export function deleteArticle(id: number): Promise<AdminGame> {
  return adminFetch<AdminGame>(`/api/admin/games/${id}/article`, { method: "DELETE" });
}

export function upsertArticle(
  id: number,
  body: Pick<AdminArticle, "kind" | "title" | "oneLiner" | "body" | "highlights" | "sponsored" | "sponsorDisclosure">,
) {
  return adminFetch<AdminArticle>(`/api/admin/games/${id}/article`, { method: "PUT", body });
}

/** 큐레이터 글 영어 번역 저장 (한국어 글이 있어야 한다) */
export function translateArticle(
  id: number,
  body: { title: string; oneLiner: string; body: string; highlights: string[] },
): Promise<AdminArticle> {
  return adminFetch<AdminArticle>(`/api/admin/games/${id}/article/translation`, { method: "PUT", body });
}

/** 영어 번역 삭제 (영어 화면에는 다시 한국어 글) */
export function clearArticleTranslation(id: number): Promise<AdminArticle> {
  return adminFetch<AdminArticle>(`/api/admin/games/${id}/article/translation`, { method: "DELETE" });
}

export function publishGame(id: number) {
  return adminFetch<AdminGame>(`/api/admin/games/${id}/publish`, { method: "POST" });
}

/**
 * "지금 뜨는" 고정·제외 (null이면 자동 기준으로 되돌림).
 * @param auto 매주 조사 반영이 고정하면 true (다음 반영 때 결과에서 빠지면 풀린다)
 */
export function changeTrendingOverride(id: number, override: TrendingOverride | null, auto = false) {
  return adminFetch<unknown>(`/api/admin/games/${id}/trending`, { method: "PUT", body: { override, auto } });
}

/** "지금 뜨는"에 고정된 게임. auto는 매주 조사 반영이 고정한 것 */
export interface TrendingPin {
  id: number;
  title: string;
  /** 매주 조사 반영이 고정했으면 true */
  auto: boolean;
  /** 고정 게임끼리의 순서 (작을수록 앞). 정하지 않았으면 null. 백엔드 배포 전 응답에는 없다 */
  order?: number | null;
  /** 미리보기용 대표 이미지. 없거나 백엔드 배포 전이면 없음 */
  headerImageUrl?: string | null;
}

/** 사이트 "지금 뜨는"과 같은 순서 (정한 순서 → 순서 없는 게임) */
export function getTrendingPins(): Promise<TrendingPin[]> {
  return adminFetch(`/api/admin/games/trending-pins`);
}

/** 고정 게임 순서를 목록 순서대로 저장 */
export function reorderTrendingPins(gameIds: number[]): Promise<TrendingPin[]> {
  return adminFetch(`/api/admin/games/trending-pins/order`, { method: "PUT", body: { gameIds } });
}

/** 상점 정보로 게임 찾기. 없으면 null */
export async function lookupGame(by: { steamAppId: number } | { itchUrl: string }): Promise<AdminGameDetail | null> {
  const query = "steamAppId" in by ? `steamAppId=${by.steamAppId}` : `itchUrl=${encodeURIComponent(by.itchUrl)}`;
  try {
    return await adminFetch<AdminGameDetail>(`/api/admin/games/lookup?${query}`);
  } catch (e) {
    if (e instanceof AdminApiError && e.status === 404) return null;
    throw e;
  }
}

export function hideGame(id: number) {
  return adminFetch<AdminGame>(`/api/admin/games/${id}/hide`, { method: "POST" });
}

export function unhideGame(id: number) {
  return adminFetch<AdminGame>(`/api/admin/games/${id}/unhide`, { method: "POST" });
}

export function replacePlayVideos(id: number, videos: { url: string; title: string }[]) {
  return adminFetch<unknown>(`/api/admin/games/${id}/videos`, { method: "PUT", body: { videos } });
}

/** 다른 채널의 참고 영상 목록 전체 저장 (주인장 영상은 그대로) */
export function replaceReferenceVideos(id: number, videos: { url: string; title: string; channelName: string }[]) {
  return adminFetch<unknown>(`/api/admin/games/${id}/reference-videos`, { method: "PUT", body: { videos } });
}

export function replaceAchievements(
  id: number,
  achievements: { name: string; description: string; videoUrl: string; iconUrl: string; nameEn: string; descriptionEn: string }[],
) {
  return adminFetch<unknown>(`/api/admin/games/${id}/achievements`, { method: "PUT", body: { achievements } });
}

/** 백엔드 SteamCommunityClient.SteamAchievement (이름·설명은 영어) */
export interface SteamAchievement {
  name: string;
  description: string | null;
  /** Steam에서 숨긴 업적 */
  hidden: boolean;
  iconUrl: string | null;
}

/** Steam 커뮤니티 업적 목록 (저장하지 않고 폼을 채우는 데만 쓴다). 502: Steam이 응답하지 않음 */
export function getSteamAchievements(appid: number): Promise<SteamAchievement[]> {
  return adminFetch(`/api/admin/ingestion/steam-achievements?appid=${appid}`);
}

/** 백엔드 DailyPickService.AdminDailyPickResponse: 오늘의 게임 후보 */
export interface AdminDailyPick {
  gameId: number;
  title: string | null;
  slug: string | null;
  intro: string;
  introEn: string | null;
  sponsored: boolean;
  /** 이 날짜(한국)에 고정. 없으면 순서대로 */
  featuredOn: string | null;
  /** 지금 사이트에 보일 수 있는지 (아니면 메인에 나오지 않는다: 공개 버튼 필요) */
  showable: boolean;
}

/** 오늘의 게임 후보 전체 (등록 순). 백엔드 배포 전이면 빈 목록 */
export async function getDailyPicks(): Promise<AdminDailyPick[]> {
  try {
    return await adminFetch<AdminDailyPick[]>(`/api/admin/games/daily-picks`);
  } catch (e) {
    if (e instanceof AdminApiError && e.status === 404) return [];
    throw e;
  }
}

/** 오늘의 게임 후보로 저장 (없으면 추가, 있으면 수정) */
export function saveDailyPick(
  id: number,
  body: { intro: string; introEn: string; sponsored: boolean; featuredOn: string | null },
) {
  return adminFetch<AdminDailyPick>(`/api/admin/games/${id}/daily-pick`, { method: "PUT", body });
}

export function removeDailyPick(id: number) {
  return adminFetch<void>(`/api/admin/games/${id}/daily-pick`, { method: "DELETE" });
}

/** 엔딩 구분과 엔딩 목록을 한 번에 저장 (멀티 엔딩은 여러 개, 단일 엔딩은 1개까지) */
export function replaceEndings(
  id: number,
  endingType: EndingType | null,
  endings: { name: string; description: string; videoUrl: string; nameEn: string; descriptionEn: string }[],
) {
  return adminFetch<unknown>(`/api/admin/games/${id}/endings`, { method: "PUT", body: { endingType, endings } });
}

/** 유저 한글패치 목록 전체 저장 */
export function replaceKoreanPatches(id: number, patches: { url: string; author: string; note: string }[]) {
  return adminFetch<unknown>(`/api/admin/games/${id}/korean-patches`, { method: "PUT", body: { patches } });
}

/**
 * Steam 게임 수동 추가(다음 수집에서 가장 먼저 받는다). 이미 수집된 게임이면 409(AdminApiError).
 */
export function addSteamSeed(appid: number): Promise<{ appid: number }> {
  return adminFetch(`/api/admin/ingestion/seeds`, { method: "POST", body: { appid } });
}

/**
 * itch.io 게임을 주소로 바로 받는다 (인기 기준 없음). 400: itch.io 게임 주소가 아님, 404: 없는 게임.
 */
/** 수집 실패 알림 메일 테스트. sent=false면 서버에 키·받는 주소가 없거나 Resend가 거절한 것 */
export function sendTestAlert(): Promise<{ sent: boolean }> {
  return adminFetch(`/api/admin/ingestion/alert-test`, { method: "POST" });
}

export function addItchGame(url: string): Promise<{ gameId: number }> {
  return adminFetch(`/api/admin/ingestion/itch`, { method: "POST", body: { url } });
}
