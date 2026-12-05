/*
 * host/immersiveStore.ts
 *
 * 沉浸态开关的共享状态：父页（soda-overlay）发 `{type:'immersive'}` 进来，
 * VisualizerHost 负责写，main.tsx 用它给整个 chrome 加类来隐藏顶栏，
 * PlayerBar 用它决定自己出不出现。
 */

import { useSyncExternalStore } from 'react';

let immersive = false;
const listeners = new Set<() => void>();

export function setImmersive(next: boolean): void {
    if (immersive === next) return;
    immersive = next;
    listeners.forEach((listener) => listener());
}

export function getImmersive(): boolean {
    return immersive;
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function useImmersive(): boolean {
    return useSyncExternalStore(subscribe, getImmersive, getImmersive);
}
