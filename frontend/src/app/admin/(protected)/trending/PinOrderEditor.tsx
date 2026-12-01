"use client";

import { useActionState, useRef, useState } from "react";
import type { TrendingPin } from "@/lib/admin/api";
import { ResultMessage } from "../components/ActionButton";
import { reorderTrendingPinsAction } from "./actions";

/** 메인 "지금 뜨는" 쇼케이스에 나오는 개수 (그 아래는 목록에서만 보인다) */
const SHOWCASE = 5;

/** 목록에서 from 위치의 항목을 to 위치로 옮긴 새 목록 */
function moveItem<T>(items: T[], from: number, to: number): T[] {
  if (from === to || to < 0 || to >= items.length) return items;
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/**
 * "지금 뜨는"에 고정한 게임의 순서. 줄을 끌어다 놓거나(마우스) 화살표로(휴대폰·키보드) 옮긴 뒤 저장하면
 * 메인 쇼케이스와 목록 맨 앞이 그 순서가 된다. 옆의 미리보기는 저장 전에도 바로 바뀐다.
 */
export function PinOrderEditor({ pins }: { pins: TrendingPin[] }) {
  const [items, setItems] = useState(pins);
  const [dragging, setDragging] = useState<number | null>(null);
  const dragIndex = useRef<number | null>(null);
  const [state, action, pending] = useActionState(reorderTrendingPinsAction, null);
  const changed = items.some((pin, index) => pin.id !== pins[index]?.id);

  if (items.length === 0) {
    return <p className="text-sm text-muted">고정한 게임이 없어요. 조사 결과를 반영하거나 게임 화면에서 고정하세요.</p>;
  }

  const startDrag = (index: number) => {
    dragIndex.current = index;
    setDragging(index);
  };
  const dragOver = (index: number) => {
    const from = dragIndex.current;
    if (from === null || from === index) return;
    setItems((prev) => moveItem(prev, from, index));
    dragIndex.current = index;
    setDragging(index);
  };
  const endDrag = () => {
    dragIndex.current = null;
    setDragging(null);
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <form action={action} className="space-y-3">
        <input type="hidden" name="ids" value={items.map((pin) => pin.id).join(",")} />
        <ol className="divide-y divide-border rounded border border-border">
          {items.map((pin, index) => (
            <li
              key={pin.id}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "move";
                // 파이어폭스는 데이터가 있어야 끌기가 시작된다
                e.dataTransfer.setData("text/plain", String(pin.id));
                startDrag(index);
              }}
              onDragOver={(e) => {
                e.preventDefault();
                dragOver(index);
              }}
              onDrop={(e) => e.preventDefault()}
              onDragEnd={endDrag}
              className={`flex cursor-grab items-center gap-3 px-3 py-2 text-sm active:cursor-grabbing ${
                dragging === index ? "bg-accent/10 opacity-60" : ""
              } ${index === SHOWCASE - 1 && items.length > SHOWCASE ? "border-b-2 border-b-accent/60" : ""}`}
            >
              <span aria-hidden className="select-none text-muted">⋮⋮</span>
              <span className="w-6 text-right font-mono text-muted">{index + 1}</span>
              <span className="min-w-0 flex-1 truncate">
                {pin.title}
                {index < SHOWCASE && <span className="ml-2 text-xs text-accent">메인</span>}
                {pin.auto && <span className="ml-2 text-xs text-muted">자동 고정</span>}
              </span>
              <button
                type="button"
                onClick={() => setItems((prev) => moveItem(prev, index, index - 1))}
                disabled={index === 0}
                aria-label={`${pin.title} 위로`}
                className="rounded border border-border px-2 py-0.5 hover:border-foreground/40 disabled:opacity-30"
              >
                ↑
              </button>
              <button
                type="button"
                onClick={() => setItems((prev) => moveItem(prev, index, index + 1))}
                disabled={index === items.length - 1}
                aria-label={`${pin.title} 아래로`}
                className="rounded border border-border px-2 py-0.5 hover:border-foreground/40 disabled:opacity-30"
              >
                ↓
              </button>
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={pending}
            className="rounded bg-accent px-4 py-1.5 text-sm text-white hover:bg-accent/90 disabled:opacity-50"
          >
            {pending ? "저장 중…" : "순서 저장"}
          </button>
          {changed && !pending && <span className="text-xs text-amber-400">저장하지 않은 변경이 있어요</span>}
          {state && <ResultMessage result={state} />}
        </div>
        <p className="text-xs text-muted">
          줄을 끌어다 원하는 칸에 놓으세요(휴대폰은 화살표). 위에서 {SHOWCASE}개가 메인 &quot;지금 뜨는&quot;에 나와요.
          새로 고정한 게임은 순서를 저장하기 전까지 맨 아래에 붙어요.
        </p>
      </form>
      <ShowcasePreview pins={items.slice(0, SHOWCASE)} />
    </div>
  );
}

/** 메인 "지금 뜨는" 쇼케이스 모양 미리보기: 1위 큰 카드 + 아래 5칸 썸네일 */
function ShowcasePreview({ pins }: { pins: TrendingPin[] }) {
  const first = pins[0];
  return (
    <section aria-label="메인 미리보기" className="space-y-2">
      <h3 className="text-sm font-medium text-muted">메인 미리보기</h3>
      <div className="space-y-2 rounded border border-border p-3">
        <div className="relative aspect-[460/215] overflow-hidden rounded bg-surface-2">
          {first?.headerImageUrl && (
            // 관리 화면 미리보기라 원본 주소를 그대로 쓴다 (Steam·itch 이미지)
            // eslint-disable-next-line @next/next/no-img-element
            <img src={first.headerImageUrl} alt="" className="h-full w-full object-cover" />
          )}
          <span className="absolute top-2 left-2 rounded bg-background/85 px-2 py-0.5 text-xs text-accent">1위</span>
          <span className="absolute right-0 bottom-0 left-0 bg-background/80 px-2 py-1 text-sm font-medium">
            {first?.title}
          </span>
        </div>
        <ol className="grid grid-cols-5 gap-2">
          {pins.map((pin, index) => (
            <li key={pin.id} className="space-y-1">
              <div className="relative aspect-[460/215] overflow-hidden rounded border border-border bg-surface-2">
                {pin.headerImageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={pin.headerImageUrl} alt="" className="h-full w-full object-cover" />
                )}
              </div>
              <p className="truncate text-[11px] text-muted">
                {index + 1}. {pin.title}
              </p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
