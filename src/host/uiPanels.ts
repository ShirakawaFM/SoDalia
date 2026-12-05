/*
 * host/uiPanels.ts
 *
 * The chrome has two dropdown panels (the style picker and the settings panel). Each used to own
 * its own `open` state, so both could be open at once — the picker's grid and the settings card
 * overlapped into one unreadable stack. A tiny module-level bus gives them one shared "which panel
 * is open" slot: opening one closes the other, and closing both leaves nothing open.
 */

export type UiPanelName = 'picker' | 'settings' | null;

let open: UiPanelName = null;
const listeners = new Set<(panel: UiPanelName) => void>();

export function requestPanel(panel: UiPanelName): void {
    open = panel;
    listeners.forEach((listener) => listener(panel));
}

export function subscribePanel(listener: (panel: UiPanelName) => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function currentPanel(): UiPanelName {
    return open;
}
