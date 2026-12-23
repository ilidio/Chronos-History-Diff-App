const { app, BrowserWindow, ipcMain, dialog, Menu, shell } = require('electron');
const path = require('path');
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const glob = require('glob');
const crypto = require('crypto');
const {
    getConflictVersions, extractMergeResult, isTrustedDevCertificate,
    checkoutPullRequest, limitForSummary, EDITABLE_GIT_KEYS,
    PRETTY_COMMIT, parseCommitLog, toPipeLines,
    isInside, realPath, isWritablePath, isPathExcluded,
    buildSearchIndex, serializeIndex, deserializeIndex, queryIndex,
    requestAi, extractText, imageMimeType,
} = require('./main-utils');

// Fix for PATH in packaged apps on macOS/Linux
if (process.platform !== 'win32') {
    const commonPaths = ['/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin', '/opt/homebrew/bin'];
    const currentPath = process.env.PATH || '';
    const newPath = Array.from(new Set([...currentPath.split(':'), ...commonPaths])).join(':');
    process.env.PATH = newPath;
}

app.on('certificate-error', (event, _webContents, url, _error, _certificate, callback) => {
    const trusted = isTrustedDevCertificate(url, app.isPackaged);
    if (trusted) event.preventDefault();
    callback(trusted);
});

let loadURL;

(async () => {
    try {
        const serve = (await import('electron-serve')).default;
        loadURL = serve({ directory: 'out' });
    } catch (e) {
        console.error("Failed to load electron-serve", e);
    }
})();

app.setName('ChronosHistoryDiff');

let mainWindow = null;

// Folders and files the renderer may write to. Only user choices made in the main
// process (dialogs, the menu) add to them: a path sent by the renderer never does.
const trustedRoots = new Set();
const trustedFiles = new Set();
let currentProject = null;

async function trustProject(folder) {
    if (!folder) return;
    trustedRoots.add(folder);
    const settings = await readAppSettings();
    settings.trustedRoots = [...new Set([...(settings.trustedRoots || []), folder])];
    await writeAppSettings(settings);
}

function openExternalUrl(url) {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
}

app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
        openExternalUrl(url);
        return { action: 'deny' };
    });
    contents.on('will-navigate', (event, url) => {
        const appOrigin = app.isPackaged ? 'app://-' : 'https://localhost:3000';
        if (url === appOrigin || url.startsWith(`${appOrigin}/`)) return;
        event.preventDefault();
        openExternalUrl(url);
    });
});

function createMenu(recentPaths = [], recentFiles = []) {
    const isMac = process.platform === 'darwin';
    
    const recentPathsSubmenu = recentPaths.length > 0 
        ? recentPaths.map(p => ({
            label: p,
            click: async () => {
                await trustProject(p);
                mainWindow?.webContents.send('menu:open-folder', p);
            }
        }))
        : [{ label: 'No Recent Folders', enabled: false }];

    const recentFilesSubmenu = recentFiles.length > 0
        ? recentFiles.map(f => {
            const filePath = typeof f === 'string' ? f : f.filePath;
            const repoPath = typeof f === 'string' ? '' : f.repoPath;
            return {
                label: path.basename(filePath),
                sublabel: filePath,
                toolTip: `${filePath}\nProject: ${repoPath || 'None'}`,
                click: async () => {
                    await trustProject(repoPath);
                    mainWindow?.webContents.send('menu:open-file', { filePath, repoPath });
                }
            };
        })
        : [{ label: 'No Recent Files', enabled: false }];

    const template = [
        ...(isMac ? [{
            label: 'ChronosHistoryDiff',
            submenu: [
                { 
                    label: 'About ChronosHistoryDiff', // Custom label
                    click: () => {
                        mainWindow?.webContents.send('menu:open-about');
                    }
                },
                { type: 'separator' },
                { role: 'services' },
                { type: 'separator' },
                { role: 'hide' },
                { role: 'hideOthers' },
                { role: 'unhide' },
                { type: 'separator' },
                { role: 'quit' }
            ]
        }] : []),
        {
            label: 'File',
            submenu: [
                { 
                    label: 'Open Folder...', 
                    accelerator: 'CmdOrCtrl+O',
                    click: async () => {
                        const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, { 
                            properties: ['openDirectory'],
                            title: 'Open Repository Folder'
                        });
                        if (!canceled && filePaths.length > 0) {
                            console.log("Sending menu:open-folder event with path:", filePaths[0]);
                            await trustProject(filePaths[0]);
                            mainWindow?.webContents.send('menu:open-folder', filePaths[0]);
                            addToRecentPaths(filePaths[0]);
                        }
                    }
                },
                {
                    label: 'Open Recent Folder',
                    submenu: recentPathsSubmenu
                },
                {
                    label: 'Open Recent File',
                    submenu: recentFilesSubmenu
                },
                { type: 'separator' },
                isMac ? { role: 'close' } : { role: 'quit' }
            ]
        },
        {
            label: 'Edit',
            submenu: [
                { role: 'undo' },
                { role: 'redo' },
                { type: 'separator' },
                { role: 'cut' },
                { role: 'copy' },
                { role: 'paste' },
                { type: 'separator' },
                {
                    label: 'Settings...',
                    accelerator: 'CmdOrCtrl+,',
                    click: () => {
                        mainWindow?.webContents.send('menu:open-settings');
                    }
                },
                { type: 'separator' },
                { role: 'delete' },
                { role: 'selectAll' }
            ]
        },
        {
            label: 'View',
            submenu: [
                { role: 'reload' },
                { role: 'forceReload' },
                { role: 'toggleDevTools' },
                { type: 'separator' },
                { role: 'resetZoom' },
                { role: 'zoomIn' },
                { role: 'zoomOut' },
                { type: 'separator' },
                { role: 'togglefullscreen' }
            ]
        },
        {
            label: 'Window',
            submenu: [
                { role: 'minimize' },
                { role: 'zoom' },
                ...(isMac ? [
                    { type: 'separator' },
                    { role: 'front' },
                    { type: 'separator' },
                    { role: 'window' }
                ] : [
                    { role: 'close' }
                ])
            ]
        },
        {
            label: 'Help',
            submenu: [
                {
                    label: 'Show Help',
                    accelerator: 'Shift+?',
                    click: () => {
                        mainWindow?.webContents.send('menu:open-help');
                    }
                },
                ...(!isMac ? [
                    {
                        label: 'About ChronosHistoryDiff',
                        click: () => {
                            mainWindow?.webContents.send('menu:open-about');
                        }
                    }
                ] : []),
                { type: 'separator' },
                {
                    label: 'Learn More',
                    click: async () => {
                        await shell.openExternal('https://github.com/ilidio/Chronos-History-Diff-App');
                    }
                }
            ]
        }
    ];

    const menu = Menu.buildFromTemplate(template);
    Menu.setApplicationMenu(menu);
}

// Runs git with an explicit argument array via execFile (no shell), so repo- and
// user-controlled values (refs, paths, search patterns, branch names) can never be
// interpreted as shell syntax. Always pass `args` as an array of strings.
function runGit(args, repoPath, options = { trim: true }) {
  const normalizedPath = path.normalize(repoPath);
  if (!Array.isArray(args)) {
      return Promise.reject(new Error('runGit: args must be an array of strings'));
  }
  console.log(`[runGit] git ${args.join(' ')} in ${normalizedPath}`);

  return new Promise((resolve, reject) => {
      execFile('git', args, {
          cwd: normalizedPath,
          maxBuffer: 1024 * 1024 * 10,
          windowsHide: true
      }, (error, stdout, stderr) => {
          if (error) {
              console.error(`[runGit] Error: ${error.message}`);
              if (stderr) console.error(`[runGit] Stderr: ${stderr}`);
              // Preserve stdout/stderr on the error so callers (e.g. `diff --no-index`,
              // which exits non-zero when differences are found) can still read output.
              const wrapped = new Error(stderr ? stderr.trim() : error.message);
              wrapped.stdout = stdout;
              wrapped.stderr = stderr;
              reject(wrapped);
          } else {
              const output = options.trim ? stdout.trim() : stdout;
              resolve(output);
          }
      });
  });
}

function getAppSettingsPath() {
    const userDataPath = app.getPath('userData');
    return path.join(userDataPath, 'chronos-app-settings.json');
}

async function readAppSettings() {
    const settingsPath = getAppSettingsPath();
    try {
        if (fs.existsSync(settingsPath)) {
            const data = await fs.promises.readFile(settingsPath, 'utf8');
            return JSON.parse(data);
        }
    } catch (e) {
        console.error("Failed to read app settings:", e);
    }
    return {}; // Return empty object if file not found or parsing fails
}

async function writeAppSettings(settings) {
    const settingsPath = getAppSettingsPath();
    try {
        await fs.promises.writeFile(settingsPath, JSON.stringify(settings, null, 2), 'utf8');
    } catch (e) {
        console.error("Failed to write app settings:", e);
        throw e;
    }
}

async function addToRecentPaths(newPath) {
    const settings = await readAppSettings();
    let recentPaths = settings.recentPaths || [];
    let recentFiles = settings.recentFiles || [];
    
    // Remove if exists, add to front, limit to 10
    recentPaths = [newPath, ...recentPaths.filter(p => p !== newPath)].slice(0, 10);
    
    settings.recentPaths = recentPaths;
    await writeAppSettings(settings);
    createMenu(recentPaths, recentFiles);
}

async function addToRecentFiles(newFilePath, repoPath) {
    const settings = await readAppSettings();
    let recentPaths = settings.recentPaths || [];
    let recentFiles = settings.recentFiles || [];
    
    const entry = { filePath: newFilePath, repoPath: repoPath };
    
    // Remove if exists (by filePath), add to front, limit to 10
    recentFiles = [entry, ...recentFiles.filter(f => (typeof f === 'string' ? f : f.filePath) !== newFilePath)].slice(0, 10);
    
    settings.recentFiles = recentFiles;
    await writeAppSettings(settings);
    createMenu(recentPaths, recentFiles);
}

async function createWindow() {
  const isMac = process.platform === 'darwin';
  
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    icon: path.join(__dirname, 'public', 'chronos_logo.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, 'preload.js')
    },
    titleBarStyle: isMac ? 'hiddenInset' : undefined,
    frame: true,
  });

  const settings = await readAppSettings();
  createMenu(settings.recentPaths || [], settings.recentFiles || []);

  if (process.platform === 'darwin') {
      try {
        app.dock.setIcon(path.join(__dirname, 'public', 'chronos_logo.png'));
      } catch (e) { console.error("Failed to set dock icon", e); }
  }

  if (app.isPackaged) {
      await loadURL(mainWindow);
  } else {
      await mainWindow.loadURL('https://localhost:3000');
      mainWindow.webContents.openDevTools();
  }
}

async function getChronosSetting(repoPath, settingName, defaultValue) {
    // 1. Check workspace settings
    const wsSettingsPath = path.join(repoPath, '.vscode', 'settings.json');
    if (fs.existsSync(wsSettingsPath)) {
        try {
            const content = fs.readFileSync(wsSettingsPath, 'utf8');
            const json = JSON.parse(content);
            if (json[`chronos.${settingName}`] !== undefined) {
                return json[`chronos.${settingName}`];
            }
        } catch {}
    }

    // 2. Check global settings
    const isMac = process.platform === 'darwin';
    const globalSettingsPath = isMac
        ? path.join(app.getPath('home'), 'Library/Application Support/Code/User/settings.json')
        : path.join(app.getPath('appData'), 'Code/User/settings.json');

    if (fs.existsSync(globalSettingsPath)) {
        try {
            const content = fs.readFileSync(globalSettingsPath, 'utf8');
            const json = JSON.parse(content);
            if (json[`chronos.${settingName}`] !== undefined) {
                return json[`chronos.${settingName}`];
            }
        } catch {}
    }

    return defaultValue;
}

function generateProjectHash(p) {
    // Simple fast string hashing for folder names (matches VS Code extension)
    let hash = 0;
    for (let i = 0; i < p.length; i++) {
        const char = p.charCodeAt(i);
        hash = ((hash << 5) - hash) + char;
        hash = hash & hash; // Convert to 32bit integer
    }
    return Math.abs(hash).toString(16).substring(0, 8);
}

function getGlobalHistoryRoot() {
    const isWin = process.platform === 'win32';
    if (isWin) {
        // C:\Users\#USER_NAME#\AppData\Local\.chronos-history
        return path.join(process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local'), '.chronos-history');
    }
    // ~/.chronos-history
    return path.join(app.getPath('home'), '.chronos-history');
}

async function findChronosHistoryDir(repoPath) {
    console.log(`[Storage] Searching history for: ${repoPath}`);
    
    // 1. Check if saveInProjectFolder is enabled or if .history exists locally
    const saveInProject = await getChronosSetting(repoPath, 'saveInProjectFolder', false);
    console.log(`[Storage] chronos.saveInProjectFolder is: ${saveInProject}`);

    const localHistory = path.join(repoPath, '.history');
    if (fs.existsSync(localHistory) && fs.existsSync(path.join(localHistory, 'index.json'))) {
        console.log(`[Storage] Found local history at: ${localHistory}`);
        return localHistory;
    }

    // 2. Check Global Shared Storage (~/.chronos-history or AppData/Local/.chronos-history)
    const globalRoot = getGlobalHistoryRoot();
    const projectHash = generateProjectHash(repoPath);
    const projectName = path.basename(repoPath);
    const sharedHistoryPath = path.join(globalRoot, `${projectName}-${projectHash}`);

    if (fs.existsSync(sharedHistoryPath) && fs.existsSync(path.join(sharedHistoryPath, 'index.json'))) {
        console.log(`[Storage] Found shared history at: ${sharedHistoryPath}`);
        return sharedHistoryPath;
    }

    // 2b. Consult the workspaces.json registry written by the editor extensions.
    // This makes discovery robust when the project folder name/hash was derived from
    // a different root path string (e.g. the Visual Studio extension), since the
    // registry records each project's actual rootPath -> {name, id} mapping.
    try {
        const registryPath = path.join(globalRoot, 'workspaces.json');
        if (fs.existsSync(registryPath)) {
            const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
            const normalizedRepo = path.normalize(repoPath).toLowerCase();
            const match = (registry.workspaces || []).find(w =>
                w && w.rootPath && path.normalize(w.rootPath).toLowerCase() === normalizedRepo);
            if (match) {
                const registeredPath = path.join(globalRoot, `${match.name}-${match.id}`);
                if (fs.existsSync(path.join(registeredPath, 'index.json'))) {
                    console.log(`[Storage] Found history via registry at: ${registeredPath}`);
                    return registeredPath;
                }
            }
        }
    } catch (e) {
        console.error('[Storage] Failed to read workspaces.json registry:', e.message);
    }

    // 3. Try custom storage path from settings
    const customPath = await getChronosSetting(repoPath, 'customStoragePath', '');
    if (customPath) {
        let resolvedPath = customPath;
        if (customPath.startsWith('~')) {
            resolvedPath = path.join(app.getPath('home'), customPath.slice(1));
        }
        const customHistoryPath = path.isAbsolute(resolvedPath) ? resolvedPath : path.join(repoPath, resolvedPath);
        // If it's a global custom path, we should also check for the project-specific subfolder
        const projectSpecificCustom = path.join(customHistoryPath, `${projectName}-${projectHash}`);
        
        if (fs.existsSync(projectSpecificCustom) && fs.existsSync(path.join(projectSpecificCustom, 'index.json'))) {
            return projectSpecificCustom;
        }
        if (fs.existsSync(customHistoryPath) && fs.existsSync(path.join(customHistoryPath, 'index.json'))) {
            return customHistoryPath;
        }
    }

    // 4. Try VS Code workspaceStorage (Legacy fallback)
    const isMac = process.platform === 'darwin';
    const appData = isMac 
        ? path.join(app.getPath('home'), 'Library/Application Support/Code/User/workspaceStorage')
        : path.join(app.getPath('appData'), 'Code/User/workspaceStorage');

    console.log(`[Storage] Checking VS Code storage at: ${appData}`);

    if (fs.existsSync(appData)) {
        try {
            const dirs = fs.readdirSync(appData);
            for (const dir of dirs) {
                const wsPath = path.join(appData, dir);
                const wsJsonPath = path.join(wsPath, 'workspace.json');
                if (fs.existsSync(wsJsonPath)) {
                    try {
                        const wsData = JSON.parse(fs.readFileSync(wsJsonPath, 'utf8'));
                        const folderUri = wsData.folder || (wsData.folders && wsData.folders[0]?.uri);
                        if (folderUri) {
                            let decodedUri = decodeURIComponent(folderUri).replace('file://', '');
                            if (process.platform === 'win32' && decodedUri.startsWith('/')) {
                                decodedUri = decodedUri.substring(1);
                            }
                            
                            const normalizedDecoded = path.normalize(decodedUri).toLowerCase();
                            const normalizedRepo = path.normalize(repoPath).toLowerCase();

                            if (normalizedDecoded === normalizedRepo) {
                                const chronosPath = path.join(wsPath, 'IldioMartins.chronos-history');
                                if (fs.existsSync(chronosPath)) {
                                    console.log(`[Storage] Match found! Workspace: ${dir}, Chronos path: ${chronosPath}`);
                                    return chronosPath;
                                }
                            }
                        }
                    } catch {}
                }
            }
        } catch (e) {
            console.error("[Storage] Error searching workspaceStorage:", e);
        }
    }

    console.log(`[Storage] No history folder found for ${repoPath}`);
    return null;
}



app.whenReady().then(async () => {
  const settings = await readAppSettings();
  createMenu(settings.recentPaths || []);
  // Projects opened before this list existed are taken from the recent folders, once.
  (settings.trustedRoots || settings.recentPaths || []).forEach(folder => trustedRoots.add(folder));
  if (!settings.trustedRoots) {
      settings.trustedRoots = [...trustedRoots];
      await writeAppSettings(settings).catch(() => {});
  }

  ipcMain.handle('app:addToRecent', async (_, path) => {
    await addToRecentPaths(path);
  });

  ipcMain.handle('app:addToRecentFile', async (_, { filePath, repoPath }) => {
    await addToRecentFiles(filePath, repoPath);
  });

  ipcMain.handle('app:getVersion', () => {
    return app.getVersion();
  });
  ipcMain.handle('git:clone', async (_, { url, destination }) => {
      if (!url || !destination || !path.isAbsolute(destination)) {
          throw new Error('A repository URL and an absolute destination folder are required');
      }
      await new Promise((resolve, reject) => {
          const child = spawn('git', ['-c', 'protocol.ext.allow=never', 'clone', '--', url, destination], {
              stdio: ['ignore', 'ignore', 'pipe'],
              env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, // fail instead of waiting for a password
              windowsHide: true
          });
          let stderr = '';
          child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
          child.on('error', reject);
          child.on('close', code => code === 0 ? resolve() : reject(new Error(stderr.trim() || `Git clone failed with code ${code}`)));
      });
      await trustProject(destination);
  });

  // Temporary copies given to external tools. A tool may read them long after it was
  // launched, so they are removed when the app quits.
  const externalDiffDirs = new Set();
  const removeDir = (dir) => {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { console.warn(e.message); }
      externalDiffDirs.delete(dir);
  };
  app.on('will-quit', () => [...externalDiffDirs].forEach(removeDir));

  ipcMain.handle('git:externalDiff', async (_, { original, modified, tool }) => {
      const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'chronos_ext_'));
      externalDiffDirs.add(dir);
      const fileA = path.join(dir, 'original.txt');
      const fileB = path.join(dir, 'modified.txt');
      const isWin = process.platform === 'win32';

      // Fixed executable + argument array per tool, so paths are never shell syntax.
      let cmd = 'bcomp';
      let args = [fileA, fileB];
      if (tool === 'vscode') { cmd = 'code'; args = ['--diff', fileA, fileB]; }
      else if (tool === 'kdiff3' || tool === 'meld') cmd = tool;
      else if (tool !== 'bc3' && tool !== 'bc4' && process.platform === 'darwin') {
          cmd = 'open'; args = ['-a', 'Beyond Compare', fileA, fileB];
      }
      const notFound = `The external diff tool "${cmd === 'open' ? 'Beyond Compare' : cmd}" could not be started. Is it installed and on the PATH?`;

      try {
          fs.writeFileSync(fileA, original || '');
          fs.writeFileSync(fileB, modified || '');

          // Windows needs a shell for .cmd launchers, which would hide a missing tool.
          if (isWin) await new Promise((resolve, reject) =>
              execFile('where', [cmd], error => error ? reject(new Error(notFound)) : resolve()));

          await new Promise((resolve, reject) => {
              const child = spawn(cmd, isWin ? args.map(a => `"${a}"`) : args, { detached: true, stdio: 'ignore', shell: isWin });
              child.on('error', () => reject(new Error(notFound)));
              // `open` exits at once and reports a missing application in its exit code.
              if (cmd === 'open') child.on('close', code => code === 0 ? resolve() : reject(new Error(notFound)));
              else child.on('spawn', resolve);
              child.unref();
          });
          return { success: true };
      } catch (e) {
          removeDir(dir);
          throw e;
      }
  });

  ipcMain.handle('git:blame', async (_, { repoPath, filePath }) => {
      return await runGit(['blame', '--porcelain', '--', filePath], repoPath, { trim: false });
  });

  ipcMain.handle('git:fileHistory', async (_, { repoPath, filePath }) => {
      // Robust git log -p --follow to catch renames and include patches
      return await runGit(['log', '-p', '--follow', PRETTY_COMMIT, '--date=iso', '--', filePath], repoPath, { trim: false });
  });

  ipcMain.handle('git:log', async (_, { repoPath, count, filePath }) => {
      const args = ['log', '-n', String(count || 50), '-p', PRETTY_COMMIT, '--date=iso'];
      if (filePath) {
          args.push('--follow', '--', filePath);
      }
      return await runGit(args, repoPath, { trim: false });
  });

  ipcMain.handle('git:show', async (_, { repoPath, ref, filePath }) => {
      return await runGit(['show', `${ref}:${filePath}`], repoPath, { trim: false });
  });

  ipcMain.handle('git:status', async (_, repoPath) => {
      // Not trimmed: the leading space of " M file" is part of the status.
      return await runGit(['status', '--porcelain'], repoPath, { trim: false });
  });

  ipcMain.handle('git:branches', async (_, data) => {
      const repoPath = typeof data === 'string' ? data : data.repoPath;
      const filePath = typeof data === 'object' ? data.filePath : null;

      const output = await runGit(['for-each-ref', '--format=%(objectname)|%(refname)|%(HEAD)', 'refs/heads/', 'refs/remotes/'], repoPath);

      if (!filePath) return output;

      // Filter branches that have changes in filePath compared to HEAD
      const lines = output.split('\n').filter(l => l);
      const results = await Promise.all(lines.map(async line => {
          const [, refName, head] = line.split('|');
          if (head === '*') return line;
          try {
              const diff = await runGit(['log', '-n', '1', `HEAD...${refName}`, '--', filePath], repoPath);
              return diff ? line : null;
          } catch { return null; }
      }));
      return results.filter(Boolean).join('\n');
  });

  ipcMain.handle('git:config', async (_, repoPath) => {
      return await runGit(['config', '--list'], repoPath);
  });

  ipcMain.handle('git:checkoutPullRequest', async (_, { repoPath, number }) => {
      return checkoutPullRequest(runGit, repoPath, number);
  });

  ipcMain.handle('git:setConfig', async (_, { repoPath, key, value }) => {
      // Other keys (core.*, alias.*) can make Git run arbitrary commands.
      if (!EDITABLE_GIT_KEYS.has(key)) throw new Error(`This Git setting cannot be changed from the app: ${key}`);
      return await runGit(['config', key, value], repoPath);
  });

  ipcMain.handle('git:lsFiles', async (_, repoPath) => {
      const { excludes = [] } = await readAppSettings();
      const output = await runGit(['ls-files'], repoPath);
      return output.split('\n').filter(file => file && !isPathExcluded(file, excludes)).join('\n');
  });

  ipcMain.handle('git:commitsForDate', async (_, { repoPath, since, until }) => {
      // Commits with the files each one changed, for AI analysis
      const output = await runGit(['log', `--since=${since}`, `--until=${until}`, PRETTY_COMMIT, '--date=iso', '--name-only'], repoPath);
      return parseCommitLog(output).map(({ id, ...commit }) => ({ hash: id, ...commit }));
  });

  ipcMain.handle('chronos:createMilestone', async (_, { repoPath, name, description, files }) => {
      try {
          const historyDir = await findChronosHistoryDir(repoPath);
          if (!historyDir) throw new Error("Chronos history folder not found");

          // Check every file before anything is written.
          const root = realPath(repoPath);
          const selected = files.map(file => {
              const fullPath = path.resolve(repoPath, file);
              const real = realPath(fullPath);
              if (!isInside(root, real)) throw new Error(`File is outside the project: ${file}`);
              return { fullPath, relPath: path.relative(root, real) };
          });
          
          const milestonesFile = path.join(historyDir, 'milestones.json');
          const milestoneId = `milestone_${Date.now()}`;
          const milestoneDir = path.join(historyDir, 'milestones', milestoneId);
          
          fs.mkdirSync(milestoneDir, { recursive: true });

          const savedFiles = [];
          for (const { fullPath, relPath } of selected) {
              if (fs.existsSync(fullPath)) {
                  const destPath = path.join(milestoneDir, relPath);
                  fs.mkdirSync(path.dirname(destPath), { recursive: true });
                  fs.copyFileSync(fullPath, destPath);
                  savedFiles.push({ originalPath: relPath, milestonePath: relPath });
              }
          }

          const milestone = {
              id: milestoneId,
              name,
              description,
              timestamp: Date.now(),
              files: savedFiles
          };

          let milestones = [];
          if (fs.existsSync(milestonesFile)) {
              milestones = JSON.parse(fs.readFileSync(milestonesFile, 'utf8'));
          }
          milestones.push(milestone);
          fs.writeFileSync(milestonesFile, JSON.stringify(milestones, null, 2));

          return milestone;
      } catch (e) {
          console.error("Failed to create milestone:", e);
          throw e;
      }
  });

  ipcMain.handle('chronos:getMilestones', async (_, repoPath) => {
      try {
          const historyDir = await findChronosHistoryDir(repoPath);
          if (!historyDir) return [];
          const milestonesFile = path.join(historyDir, 'milestones.json');
          if (!fs.existsSync(milestonesFile)) return [];
          return JSON.parse(fs.readFileSync(milestonesFile, 'utf8'));
      } catch (e) {
          console.error("Failed to get milestones:", e);
          return [];
      }
  });

  ipcMain.handle('git:getConflictVersions', async (_, { repoPath, filePath }) => {
      return getConflictVersions(runGit, repoPath, filePath);
  });

  ipcMain.handle('ai:semanticSearch', async (_, { query, history, apiKey, model, provider, endpoint, context, language }) => {
      try {
          const prompt = `You are an expert repository search assistant. 
Find the most relevant entries from the provided history list that match the user's intent query.
User Query: "${query}"
${context ? `Additional Context: ${context}` : ''}
Response language: ${language || 'English'}.

History List:
${history.map((h, i) => `${i}. ID: ${h.id} | Message: ${h.message} | Author: ${h.author} | Date: ${h.date || h.timestamp}`).join('\n')}

Instructions:
1. Identify up to 10 most relevant entries.
2. Return ONLY a JSON array of the IDs (hashes) of these entries, in order of relevance.
3. If none are relevant, return an empty array [].
Example: ["hash1", "hash2"]

Output (JSON ONLY):`;

          const data = await requestAi({ provider, endpoint, apiKey, model }, prompt);
          const text = extractText(data);
          const jsonMatch = text.match(/\[.*\]/s);
          if (jsonMatch) {
              return JSON.parse(jsonMatch[0]);
          }
          return [];
      } catch (e) {
          console.error("Gemini AI Semantic Search Error:", e);
          throw e;
      }
  });

  ipcMain.handle('ai:resolveConflict', async (_, { base, ours, theirs, apiKey, model, provider, endpoint, language }) => {
      try {
          const prompt = `You are an expert senior software engineer. 
Your task is to resolve a 3-way merge conflict.
Base: (The common ancestor)
Ours: (Current local changes)
Theirs: (Incoming remote changes)

Please analyze the changes from both sides and provide a single, unified, merged version of the file that correctly preserves the logic from both "Ours" and "Theirs" where possible, or picks the most sensible version if they conflict directly.
Do NOT include any conflict markers like <<<<<<<, =======, or >>>>>>> in your final output.
Return ONLY the merged file content, no explanations or markdown blocks.

Language: ${language || 'English'}

BASE CONTENT:
${base}

OURS CONTENT:
${ours}

THEIRS CONTENT:
${theirs}

MERGED CONTENT:`;

          const data = await requestAi({ provider, endpoint, apiKey, model }, prompt);
          return extractMergeResult(data, ours);
      } catch (e) {
          console.error("Gemini AI Conflict Resolution Error:", e);
          throw e;
      }
  });

  ipcMain.handle('ai:summarizeDiff', async (_, { original, modified, apiKey, model, provider, endpoint, context, language }) => {
      try {
          const prompt = `You are an expert senior software engineer. 
Analyze the following code changes (original vs modified) and provide a concise, technical summary of what was changed and why it might have been changed.
Focus on logic changes, bug fixes, and refactoring. Ignore minor formatting if possible.
${context ? `Additional Context: ${context}` : ''}
Response language: ${language || 'English'}.

Original Code:
${limitForSummary(original)}

Modified Code:
${limitForSummary(modified)}

Summary:`;

          const data = await requestAi({ provider, endpoint, apiKey, model }, prompt);
          return extractText(data);
      } catch (e) {
          console.error("Gemini AI Diff Error:", e);
          throw e;
      }
  });

  ipcMain.handle('git:dailyBrief', async (_, { commits, apiKey, model, provider, endpoint, language }) => {
      try {
          const prompt = `You are a professional software engineering lead. 
Analyze the following git commits from a developer's single day of work and provide a concise, high-level summary of progress.
Group changes by feature or category. Use bullet points. 
Response language: ${language || 'English'}.

Commits:
${commits.map(c => `- ${c.message} (${c.files.join(', ')})`).join('\n')}

Summary:`;

          const data = await requestAi({ provider, endpoint, apiKey, model }, prompt);
          return extractText(data);
      } catch (e) {
          console.error("Gemini AI Error:", e);
          throw e;
      }
  });

  ipcMain.handle('git:selectionHistory', async (_, { repoPath, filePath, startLine, endLine }) => {
      // git log -L <start>,<end>:<file>
      const output = await runGit(['log', '-L', `${startLine},${endLine}:${filePath}`, PRETTY_COMMIT, '--date=iso'], repoPath);
      return toPipeLines(output);
  });

  ipcMain.handle('git:searchHistory', async (_, { repoPath, filePath, searchText }) => {
      // git log -S "text" <file>
      const output = await runGit(['log', `-S${searchText}`, PRETTY_COMMIT, '--date=iso', '--', filePath], repoPath);
      return toPipeLines(output);
  });

  ipcMain.handle('git:grepHistory', async (_, { repoPath, pattern, user, since, until }) => {
      // git log -G "pattern" --name-only to see which files changed
      const args = ['log', `-G${pattern}`, PRETTY_COMMIT, '--date=iso', '--name-only'];
      if (user) args.push(`--author=${user}`);
      if (since) args.push(`--since=${since}`);
      if (until) args.push(`--until=${until}`);

      const output = await runGit(args, repoPath);
      return parseCommitLog(output).map(commit => ({ ...commit, type: 'git' }));
  });

  ipcMain.handle('git:getSearchSnippet', async (_, { repoPath, commitId, pattern, filePath }) => {
      try {
          // Use git show with -G to find the diff lines containing the pattern
          const output = await runGit(['show', `-G${pattern}`, commitId, '--', filePath], repoPath, { trim: false });
          
          // Find the first matching line in the diff and return some context
          const lines = output.split('\n');
          const matchIndex = lines.findIndex(l => l.includes(pattern) && (l.startsWith('+') || l.startsWith('-')));
          
          if (matchIndex !== -1) {
              const start = Math.max(0, matchIndex - 3);
              const end = Math.min(lines.length, matchIndex + 4);
              return lines.slice(start, end).join('\n');
          }
          return null;
      } catch (e) {
          console.error("Failed to get snippet:", e);
          return null;
      }
  });

  // --- SEARCH INDEXING LOGIC ---
  // The index holds file contents, so it lives in userData, never in the project.
  let searchIndex = null;
  const indexFileFor = (repoPath) => path.join(app.getPath('userData'), 'search-index',
      `${crypto.createHash('sha256').update(path.resolve(repoPath)).digest('hex').slice(0, 16)}.json`);

  ipcMain.handle('search:rebuildIndex', async (_, repoPath) => {
      console.log(`[Indexer] Rebuilding index for: ${repoPath}`);
      try {
          const files = await listProjectFiles(repoPath);
          const historyDir = await findChronosHistoryDir(repoPath);
          const { snapshots } = await readHistoryIndex(repoPath, historyDir);

          searchIndex = await buildSearchIndex(repoPath, files.filter(f => path.basename(f) !== 'search_index.json'), historyDir, snapshots);
          currentProject = repoPath;

          const target = indexFileFor(repoPath);
          await fs.promises.mkdir(path.dirname(target), { recursive: true });
          await fs.promises.writeFile(target, serializeIndex(searchIndex), { mode: 0o600 });

          return { success: true, fileCount: searchIndex.files.size, termCount: searchIndex.terms.size };
      } catch (e) {
          console.error("Indexing failed:", e);
          throw e;
      }
  });

  ipcMain.handle('search:indexedSearch', async (_, filters) => {
      if (currentProject && searchIndex?.repoPath !== currentProject) {
          try {
              searchIndex = deserializeIndex(await fs.promises.readFile(indexFileFor(currentProject), 'utf8'));
          } catch {
              searchIndex = null; // never built for this project
          }
      }
      return queryIndex(searchIndex, filters);
  });

  ipcMain.handle('dialog:openDirectory', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory'],
      title: 'Select Repository Folder'
    });
    if (!canceled && filePaths?.length) await trustProject(filePaths[0]);
    return { canceled, filePaths: filePaths || [] };
  });

  ipcMain.handle('git:showBinary', async (_, { repoPath, ref, filePath }) => {
      return new Promise((resolve, reject) => {
          const child = spawn('git', ['show', `${ref}:${filePath}`], { cwd: repoPath });
          const chunks = [];
          child.stdout.on('data', c => chunks.push(c));
          child.stderr.resume();
          child.on('error', reject);
          child.on('close', (code) => {
              if (code === 0) {
                  const buffer = Buffer.concat(chunks);
                  resolve(buffer.toString('base64'));
              } else {
                  resolve(null);
              }
          });
      });
  });

  ipcMain.handle('git:diffDetails', async (_, { repoPath, filePath, staged }) => {
      const patchArgs = staged ? ['diff', '--staged', '--', filePath] : ['diff', '--', filePath];
      const patch = await runGit(patchArgs, repoPath).catch(() => '');

      let original = '';
      let modified = '';

      if (staged) {
          try {
              original = await runGit(['show', `HEAD:${filePath}`], repoPath);
          } catch {}
          try {
              modified = await runGit(['show', `:${filePath}`], repoPath);
          } catch {}
      } else {
          try {
              original = await runGit(['show', `:${filePath}`], repoPath);
          } catch {
          }
          try {
              const normalizedPath = path.resolve(repoPath, filePath);
              if (fs.existsSync(normalizedPath)) {
                  modified = fs.readFileSync(normalizedPath, 'utf8');
              }
          } catch {}
      }

      return { patch, original, modified };
  });

  ipcMain.handle('git:compareFiles', async (_, { repoPath, pathA, refA, pathB, refB }) => {
      console.log(`[Compare] Starting comparison: ${pathA} vs ${pathB}`);
      let contentA = '';
      let contentB = '';
      
      const getFileContent = async (filePath, gitRef) => {
          if (!filePath) return '';
          // Normalize path for Git (always use forward slashes)
          const normalizedFilePath = filePath.replace(/\\/g, '/');
          try {
              if (gitRef) {
                  console.log(`[Compare] Fetching git content for ${gitRef}:${normalizedFilePath}`);
                  return await runGit(['show', `${gitRef}:${normalizedFilePath}`], repoPath, { trim: false });
              } else {
                  // 1. Check if path is absolute
                  if (path.isAbsolute(filePath)) {
                      if (fs.existsSync(filePath)) return await fs.promises.readFile(filePath, 'utf8');
                      return '';
                  }

                  // 2. Check if it's a relative history path
                  if (filePath.startsWith('.history/')) {
                      const historyDir = await findChronosHistoryDir(repoPath);
                      if (historyDir) {
                          const storageName = filePath.substring(9); 
                          const fullHistoryPath = path.join(historyDir, storageName);
                          if (fs.existsSync(fullHistoryPath)) {
                              return await fs.promises.readFile(fullHistoryPath, 'utf8');
                          }
                      }
                  }

                  // 3. Normal project relative path
                  const fullPath = path.join(repoPath, filePath);
                  if (fs.existsSync(fullPath)) {
                      return await fs.promises.readFile(fullPath, 'utf8');
                  }
                  return '';
              }
          } catch (e) {
              console.warn(`[Compare] Error reading ${normalizedFilePath} (${gitRef || 'Working'}):`, e.message);
              // For comparison, we return empty string if the file/ref doesn't exist
              return '';
          }
      };

      contentA = await getFileContent(pathA, refA);
      contentB = await getFileContent(pathB, refB);
      
      console.log(`[Compare] Content A size: ${contentA.length}, Content B size: ${contentB.length}`);

      const tmpDir = app.getPath('temp');
      const fileATmp = path.join(tmpDir, `chronos_a_${Date.now()}.txt`);
      const fileBTmp = path.join(tmpDir, `chronos_b_${Date.now()}.txt`);

      try {
          fs.writeFileSync(fileATmp, contentA);
          fs.writeFileSync(fileBTmp, contentB);

          let patch = '';
          try {
              // git diff --no-index returns 1 if diffs found, which execFile treats as error
              patch = await runGit(['diff', '--no-index', '--color=never', fileATmp, fileBTmp], repoPath);
          } catch (e) {
              // Capture stdout from the error object if git diff found differences
              if (e.stdout || e.stderr) {
                  patch = e.stdout || e.stderr;
              } else if (e.message && e.message.includes('diff')) {
                  patch = e.message; 
              }
          }

          return { 
              patch: patch || '', 
              original: contentA, 
              modified: contentB 
          };
      } catch (err) {
          console.error("[Compare] Diff process error:", err);
          return { patch: '', original: contentA, modified: contentB };
      } finally {
          try {
              if (fs.existsSync(fileATmp)) fs.unlinkSync(fileATmp);
              if (fs.existsSync(fileBTmp)) fs.unlinkSync(fileBTmp);
          } catch {}
      }
  });

  ipcMain.handle('dialog:saveFile', async (_, { defaultPath, filters }) => {
      const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
          defaultPath,
          filters: Array.isArray(filters) && filters.length ? filters : [{ name: 'Chronos Diff Files', extensions: ['cdiff'] }]
      });
      if (!canceled && filePath) trustedFiles.add(filePath);
      return { canceled, filePath };
  });

  // Image preview: a data URL for the working file (ref null) or for a Git revision.
  ipcMain.handle('git:fileDataUrl', async (_, { repoPath, filePath, ref }) => {
      const type = imageMimeType(filePath);
      if (!type || (ref && ref.startsWith('-'))) return null;
      const fullPath = path.resolve(repoPath, filePath);
      if (!isInside(path.resolve(repoPath), fullPath)) return null;
      const relative = path.relative(repoPath, fullPath).replace(/\\/g, '/');
      const limit = 20 * 1024 * 1024;
      try {
          let content;
          if (ref) {
              content = await new Promise((resolve, reject) => execFile('git', ['show', `${ref}:./${relative}`],
                  { cwd: repoPath, encoding: 'buffer', maxBuffer: limit, windowsHide: true },
                  (error, stdout) => error ? reject(error) : resolve(stdout)));
          } else {
              if (!isInside(realPath(repoPath), realPath(fullPath)) || (await fs.promises.stat(fullPath)).size > limit) return null;
              content = await fs.promises.readFile(fullPath);
          }
          return `data:${type};base64,${content.toString('base64')}`;
      } catch (e) {
          console.warn(`[fileDataUrl] ${relative} (${ref || 'working'}): ${e.message}`);
          return null;
      }
  });

  ipcMain.handle('fs:readChronosSnapshotContent', async (_, { repoPath, storagePath }) => {
    try {
      const historyFolderPath = await findChronosHistoryDir(repoPath);
      if (!historyFolderPath) throw new Error("History folder not found");
      
      const snapshotFilePath = path.isAbsolute(storagePath) ? storagePath : path.join(historyFolderPath, storagePath);

      if (!fs.existsSync(snapshotFilePath)) {
        throw new Error(`Snapshot file not found: ${snapshotFilePath}`);
      }

      const content = await fs.promises.readFile(snapshotFilePath, 'utf8');
      return content;
    } catch (error) {
      console.error(`Failed to read snapshot content:`, error);
      throw new Error(`Failed to read snapshot content: ${error.message}`);
    }
  });

  async function readHistoryIndex(repoPath, historyDir) {
      const indexPath = historyDir && path.join(historyDir, 'index.json');
      if (!indexPath || !fs.existsSync(indexPath)) return { snapshots: [] };

      const index = JSON.parse(await fs.promises.readFile(indexPath, 'utf8'));
      const { excludes = [] } = await readAppSettings();
      const relative = (file) => path.isAbsolute(file) ? path.relative(repoPath, file) : file;
      return {
          ...index,
          snapshots: (index.snapshots || []).filter(s => !isPathExcluded(relative(s.filePath || ''), excludes))
      };
  }

  ipcMain.handle('fs:readChronosHistoryIndex', async (_, repoPath) => {
    try {
      return await readHistoryIndex(repoPath, await findChronosHistoryDir(repoPath));
    } catch (error) {
      console.error(`Failed to read Chronos History index for ${repoPath}:`, error);
      throw new Error(`Failed to read Chronos History index: ${error.message}`);
    }
  });

  async function listProjectFiles(directoryPath) {
      const { excludes = [] } = await readAppSettings();
      const files = await glob.glob('**/*', {
          cwd: directoryPath,
          nodir: true,
          ignore: ['**/.git/**', '**/.history/**', '**/node_modules/**', '**/dist/**', '**/.next/**']
      });
      return files.filter(file => !isPathExcluded(file, excludes));
  }

  ipcMain.handle('fs:readAllFiles', async (_, directoryPath) => {
    try {
      const files = await listProjectFiles(directoryPath);
      currentProject = directoryPath;
      return files.map(file => ({
        name: path.basename(file),
        isDirectory: false,
        isFile: true,
        path: path.join(directoryPath, file).replace(/\\/g, '/') // Ensure forward slashes for consistency
      }));
    } catch (error) {
      console.error(`Failed to read all files in ${directoryPath}:`, error);
      throw new Error(`Failed to read all files: ${error.message}`);
    }
  });

  const assertWritable = (filePath) => {
      if (!isWritablePath(filePath, trustedRoots, trustedFiles)) {
          throw new Error(`Writing is only allowed inside a project opened from the app: ${filePath}`);
      }
  };

  ipcMain.handle('fs:writeFile', async (_, { path: filePath, content }) => {
      assertWritable(filePath);
      await fs.promises.writeFile(path.normalize(filePath), content);
  });

  // Chronos Excludes IPC handlers
  ipcMain.handle('chronos:getExcludes', async () => {
      const settings = await readAppSettings();
      return settings.excludes || [];
  });

  ipcMain.handle('chronos:setExcludes', async (_, excludes) => {
      const settings = await readAppSettings();
      settings.excludes = (Array.isArray(excludes) ? excludes : []).filter(e => typeof e === 'string' && e.trim());
      await writeAppSettings(settings);
  });

  createWindow();
});


app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
