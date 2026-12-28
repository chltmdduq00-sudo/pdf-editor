const { contextBridge, ipcRenderer, webUtils } = require("electron");
const call = async (ch, ...a) => { const r = await ipcRenderer.invoke(ch, ...a); if (r.err) throw new Error(r.err); return r.ok; };
const on = ch => f => { ipcRenderer.on(ch, (_, x) => f(x)); };
const api = {}; for (const [k, ch] of Object.entries({ ready: "ready", open: "open", read: "read", write: "write", saveAs: "saveas", exportFile: "export", recents: "recents", reveal: "reveal", title: "title", print: "print", printers: "printers", papers: "papers", printerSaved: "printerSaved", printerForget: "printerForget", printerSetup: "printerSetup", jobOpen: "jobOpen", jobPage: "jobPage", jobPrint: "jobPrint", jobClose: "jobClose", printLog: "printLog", quit: "quit", updateStatus: "update:status", updateCheck: "update:check", updateAuto: "update:auto", updateRestart: "update:restart", updateBack: "update:back", defaultApp: "defaultApp", aiSend: "ai:send", aiStop: "ai:stop", aiReset: "ai:reset", aiStatus: "ai:status", aiConfig: "ai:config", aiLogin: "ai:login", aiLink: "ai:link", aiResult: "ai:result" })) api[k] = (...a) => call(ch, ...a);
for (const [k, ch] of Object.entries({ onOpen: "open", onClosing: "closing", onUpdate: "update", onAiEvent: "ai:event", onAiTool: "ai:tool", onAiCancel: "ai:cancel" })) api[k] = on(ch);
// 끌어다 놓은 파일: 실제 파일 객체일 때만 경로를 얻는다
api.dropped = file => { const p = webUtils.getPathForFile(file); return p ? call("drop", p) : Promise.resolve(null); };
contextBridge.exposeInMainWorld("desktop", api);
