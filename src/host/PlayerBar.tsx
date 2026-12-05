/*
 * host/PlayerBar.tsx
 *
 * 沉浸态的底部播放条：直接套 Folia 自己的 <ProgressBar>（`variant="line"`，
 * 就是它播放器里那条细进度条），左右配播放/暂停与时间，配色跟随封面主题。
 *
 * 控件只发消息给父页（汽水页面），真正的 seek / 播放暂停由父页调 transport 完成：
 *   { type: 'seek', time }     —— 已有协议
 *   { type: 'toggle' }         —— 新增，父页按当前播放状态决定 resume / suspend
 *
 * Folia 的 ProgressBar 会拉进它自己的 mods 注册表与歌曲笔记标记；万一某个依赖在独立宿主里
 * 不成立，下面的 ErrorBoundary 会退回一条同样外观的 <input type=range>，不让整条播放条消失。
 */

import React, { useCallback, useMemo } from 'react';
import { type MotionValue, useMotionValueEvent } from 'framer-motion';

import ProgressBar from '../folia/src/components/ProgressBar';
import type { Theme } from '../folia/src/types';

const postToParent = (message: unknown) => {
    try {
        (window.parent as Window).postMessage(message, '*');
    } catch {
        /* 父页不在 */
    }
};

const formatTime = (seconds: number): string => {
    if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
    const total = Math.floor(seconds);
    const minutes = Math.floor(total / 60);
    const rest = total % 60;
    return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
};

class ProgressBoundary extends React.Component<
    { children: React.ReactNode; value: number; max: number; onSeek: (time: number) => void },
    { failed: boolean }
> {
    constructor(props: { children: React.ReactNode; value: number; max: number; onSeek: (time: number) => void }) {
        super(props);
        this.state = { failed: false };
    }

    static getDerivedStateFromError() {
        return { failed: true };
    }

    render() {
        if (!this.state.failed) return this.props.children;
        // 兜底：一条同位置、同样细的滑块，外观接近 Folia 的 line 变体
        return (
            <input
                className="soda-folia-playerbar-fallback"
                type="range"
                min={0}
                max={Math.max(1, this.props.max)}
                step={0.1}
                value={Math.min(this.props.max || 1, this.props.value)}
                onChange={(event) => this.props.onSeek(Number(event.target.value))}
                aria-label="播放进度"
            />
        );
    }
}

interface PlayerBarProps {
    currentTime: MotionValue<number>;
    duration: number;
    playing: boolean;
    theme: Theme;
}

const PlayerBar: React.FC<PlayerBarProps> = ({ currentTime, duration, playing, theme }) => {
    const [position, setPosition] = React.useState(currentTime.get());
    useMotionValueEvent(currentTime, 'change', (value) => setPosition(value));

    const onSeek = useCallback((time: number) => {
        postToParent({ type: 'seek', time });
        setPosition(time);
    }, []);

    const onToggle = useCallback(() => {
        postToParent({ type: 'toggle' });
    }, []);

    const colors = useMemo(
        () => ({
            primaryColor: theme.accentColor || theme.primaryColor,
            secondaryColor: 'rgba(255,255,255,0.55)',
            trackColor: 'rgba(255,255,255,0.16)',
        }),
        [theme],
    );

    return (
        <div className="soda-folia-playerbar">
            <button
                type="button"
                className="soda-folia-playerbar-toggle"
                onClick={onToggle}
                aria-label={playing ? '暂停' : '播放'}
                title={playing ? '暂停（空格）' : '播放（空格）'}
            >
                {playing ? (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <rect x="6" y="5" width="4" height="14" rx="1" />
                        <rect x="14" y="5" width="4" height="14" rx="1" />
                    </svg>
                ) : (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <path d="M8 5.5v13l11-6.5z" />
                    </svg>
                )}
            </button>

            <span className="soda-folia-playerbar-time">{formatTime(position)}</span>

            <div className="soda-folia-playerbar-track">
                <ProgressBoundary value={position} max={duration} onSeek={onSeek}>
                    <ProgressBar
                        currentTime={currentTime}
                        duration={duration}
                        onSeek={onSeek}
                        variant="line"
                        chorusMarker={false}
                        {...colors}
                    />
                </ProgressBoundary>
            </div>

            <span className="soda-folia-playerbar-time">{formatTime(duration)}</span>
        </div>
    );
};

export default PlayerBar;
