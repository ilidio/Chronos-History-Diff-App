const { contextBridge, ipcRenderer } = require('electron');

// Sandboxed preload: the renderer can only reach these channels.
const INVOKE_CHANNELS = [
    'ai:resolveConflict', 'ai:semanticSearch', 'ai:summarizeDiff',
    'app:addToRecent', 'app:addToRecentFile', 'app:getVersion',
    'chronos:createMilestone', 'chronos:getExcludes', 'chronos:getMilestones', 'chronos:setExcludes',
    'dialog:openDirectory', 'dialog:saveFile',
    'fs:readAllFiles', 'fs:readChronosHistoryIndex', 'fs:readChronosSnapshotContent',
    'fs:writeFile',
    'git:blame', 'git:branches', 'git:clone', 'git:commitsForDate', 'git:compareFiles', 'git:config',
    'git:checkoutPullRequest', 'github:hasToken', 'github:issues', 'github:pulls', 'github:remote', 'github:setToken', 'git:dailyBrief', 'git:diffDetails', 'git:externalDiff', 'git:fileDataUrl', 'git:fileHistory',
    'git:getConflictVersions', 'git:getSearchSnippet', 'git:grepHistory', 'git:log', 'git:lsFiles',
    'git:searchHistory', 'git:selectionHistory', 'git:setConfig', 'git:show', 'git:showBinary', 'git:status',
    'search:indexedSearch', 'search:rebuildIndex',
];
const EVENT_CHANNELS = [
    'menu:open-about', 'menu:open-file', 'menu:open-folder', 'menu:open-help', 'menu:open-settings',
];

const assertAllowed = (channels, channel) => {
    if (!channels.includes(channel)) throw new Error(`IPC channel not allowed: ${channel}`);
};
const wrappers = new Map(); // channel -> Map(listener -> wrapper)

contextBridge.exposeInMainWorld('electron', {
    ipcRenderer: {
        invoke: async (channel, ...args) => {
            assertAllowed(INVOKE_CHANNELS, channel);
            return ipcRenderer.invoke(channel, ...args);
        },
        // Returns an unsubscribe function: functions lose their identity across the
        // context bridge, so `removeListener` alone cannot be relied on.
        on: (channel, func) => {
            assertAllowed(EVENT_CHANNELS, channel);
            const wrapper = (event, ...args) => func({}, ...args);
            if (!wrappers.has(channel)) wrappers.set(channel, new Map());
            wrappers.get(channel).set(func, wrapper);
            ipcRenderer.on(channel, wrapper);
            return () => {
                ipcRenderer.removeListener(channel, wrapper);
                wrappers.get(channel)?.delete(func);
            };
        },
        removeAllListeners: (channel) => {
            assertAllowed(EVENT_CHANNELS, channel);
            wrappers.delete(channel);
            ipcRenderer.removeAllListeners(channel);
        },
        removeListener: (channel, func) => {
            assertAllowed(EVENT_CHANNELS, channel);
            const wrapper = wrappers.get(channel)?.get(func);
            if (!wrapper) return;
            ipcRenderer.removeListener(channel, wrapper);
            wrappers.get(channel).delete(func);
        },
    }
});
