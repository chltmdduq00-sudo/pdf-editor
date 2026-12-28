// 자동 업데이트. GitHub 공개 저장소의 updates 브랜치에서 목록을 받아 서명을 확인하고, 바뀐 파일만 받아 둔다. 다음에 켤 때 boot.mjs가 바꾼다.
import fs from "node:fs"; import path from "node:path"; import zlib from "node:zlib"; import { spawn } from "node:child_process";
import { readManifest, newer, sha, PART } from "./verify.mjs";
export class Updater {
  constructor({ base, fetch, boot, emit }) { Object.assign(this, { base, fetch, boot, emit, last: null, job: null }); }
  async get(url, max, on) {
    const c = new AbortController(); let t; const alive = () => { clearTimeout(t); t = setTimeout(() => c.abort(), 45000); }; alive();
    try { const r = await this.fetch(url, { signal: c.signal, cache: "no-store" }); if (!r.ok) throw new Error(r.status === 404 ? "아직 올라온 업데이트가 없습니다" : `서버가 ${r.status}로 답했습니다`); const l = []; let n = 0; for await (const x of r.body) { alive(); n += x.length; if (n > max) throw new Error("파일이 너무 큽니다"); l.push(Buffer.from(x)); on?.(x.length); } return Buffer.concat(l); }
    catch (e) { throw /abort|net::|fetch failed|ERR_/i.test(e.name + e.message) ? new Error("인터넷에 연결하지 못했습니다") : e; } finally { clearTimeout(t); }
  }
  check() { return this.job ||= this.run().then(r => (this.last = { t: Date.now(), ...r }), e => (this.last = { t: Date.now(), kind: "error", why: e.message })).finally(() => { this.job = null; }); }
  async run() {
    const B = this.boot, all = await this.get(this.base + "/latest.txt", 262144), cut = all.indexOf(10), sig = Buffer.from(all.subarray(0, Math.max(0, cut)).toString("latin1"), "base64"), json = all.subarray(cut + 1), m = readManifest(json, sig, B.pub), s = B.read();
    if (!newer(m.version, B.version)) return { kind: "latest" }; if (s.bad.includes(m.version)) return { kind: "skipped", version: m.version };
    const D = this.base + "/files/";
    if (m.shell > B.shell) {
      if (!m.setup) throw new Error("설치 파일이 없는 업데이트입니다"); if (s.setup?.version === m.version && s.setup.tries >= 2) return { kind: "manual", version: m.version };
      const f = path.join(B.dir, m.setup.name); let ok = false; try { ok = sha(fs.readFileSync(f)) === m.setup.sha; } catch { } if (!ok) { const l = []; for (let i = 0; i < Math.ceil(m.setup.size / PART); i++) l.push(await this.get(`${D}${m.setup.sha.slice(0, 32)}.${i}`, PART)); const b = Buffer.concat(l); if (b.length !== m.setup.size || sha(b) !== m.setup.sha) throw new Error("받은 설치 파일이 서명된 것과 다릅니다"); fs.mkdirSync(B.dir, { recursive: true }); fs.writeFileSync(f, b); }
      const n = B.read(); n.setup = { version: m.version, sha: m.setup.sha, name: m.setup.name, tries: n.setup?.version === m.version ? n.setup.tries : 0 }; B.save(n); return this.done({ kind: "staged", version: m.version, notes: m.notes, setup: true });
    }
    if (s.active === m.version) return { kind: "staged", version: m.version, notes: m.notes };
    const dir = B.at(m.version), tmp = dir + ".tmp"; fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
    try {
      for (const f of m.files) {
        let b = null; for (const d of [B.base, process.resourcesPath]) try { const x = fs.readFileSync(path.join(d, f.p)); if (x.length === f.size && sha(x) === f.sha) { b = x; break; } } catch { } // 안 바뀐 파일은 지금 것을 쓴다
        if (!b) { b = zlib.gunzipSync(await this.get(D + f.sha.slice(0, 32) + ".gz", f.size + 65536), { maxOutputLength: f.size + 1 }); if (b.length !== f.size || sha(b) !== f.sha) throw new Error("받은 파일이 서명된 것과 다릅니다"); }
        const p = path.join(tmp, f.p); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, b);
      }
      fs.writeFileSync(path.join(tmp, "update.json"), json); fs.writeFileSync(path.join(tmp, "update.sig"), sig); fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(tmp, dir);
    } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
    const n = B.read(); n.prev = B.version === B.builtin ? null : B.version; n.active = m.version; n.tries = 0; delete n.rolled; B.save(n); return this.done({ kind: "staged", version: m.version, notes: m.notes });
  }
  done(r) { this.emit?.(r); return r; }
  // 설치 파일째 바꾸는 업데이트: 프로그램이 끝날 때 조용히 설치한다. 실행 직전에 서명된 해시와 다시 맞춰 본다.
  runSetup(again) { const B = this.boot, s = B.read(), u = s.setup; if (!u || !newer(u.version, B.version) || u.tries >= 2) return false; const f = path.join(B.dir, u.name); try { if (sha(fs.readFileSync(f)) !== u.sha) throw 0; } catch { delete s.setup; B.save(s); return false; } u.tries++; B.save(s); spawn(f, ["/S", "--updated", ...(again ? ["--force-run"] : [])], { detached: true, stdio: "ignore" }).on("error", () => { }).unref(); return true; }
}
