import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { readLiveCodexUsage } from "./live-usage.js";
import { createCodexAdapter } from "./adapter.js";

it("initializes then performs only the read RPC", async () => {
  const script = `
    const rl = require('readline').createInterface({input:process.stdin});
    let initialized=false;
    rl.on('line', line => {
      const m=JSON.parse(line);
      if(m.method==='initialize') console.log(JSON.stringify({id:m.id,result:{}}));
      else if(m.method==='initialized') initialized=true;
      else if(m.method==='account/rateLimits/read' && initialized && m.params.excludeResetCreditDetails===false)
        console.log(JSON.stringify({id:m.id,result:{rateLimitResetCredits:{availableCount:3,credits:null}}}));
      else process.exit(2);
    });`;
  const result = await readLiveCodexUsage(process.execPath, ["-e", script]);
  assert.deepEqual(result.rateLimitResetCredits, { availableCount: 3, credits: null });
});

it("identifies itself with the packaged app version", async () => {
  const { version } = JSON.parse(readFileSync("package.json", "utf8"));
  const script = `require('readline').createInterface({input:process.stdin}).on('line',l=>{
    const m=JSON.parse(l);
    if(m.id===1) { client=m.params.clientInfo; console.log(JSON.stringify({id:1,result:{}})); }
    if(m.id===2) console.log(JSON.stringify({id:2,result:{client}}));
  }); let client;`;
  const result = await readLiveCodexUsage(process.execPath, ["-e", script]);
  assert.equal((result.client as { version: string }).version, version);
});

it("terminates an unresponsive app-server", async () => {
  await assert.rejects(readLiveCodexUsage(process.execPath, ["-e", "setInterval(()=>{},1000)"], 100), /timed out/);
});

it("rejects RPC errors without returning private server details", async () => {
  const script = `require('readline').createInterface({input:process.stdin}).on('line',l=>console.log(JSON.stringify({id:JSON.parse(l).id,error:{message:'private token'}})));`;
  await assert.rejects(readLiveCodexUsage(process.execPath, ["-e", script]), /rejected the usage request/);
});

it("uses authoritative counts even when detail rows are absent or capped", async () => {
  const adapter = createCodexAdapter({ demoMode: false, includeDefaultDataPaths: false,
    readLiveUsage: async () => ({ rateLimitResetCredits: { availableCount: 3, credits: null } }) });
  const result = await adapter.scan({ now: new Date() });
  assert.equal(result.resetCreditAvailableCount, 3);
  assert.deepEqual(result.resetCredits, []);
});

it("a successful zero count clears previously available detail rows", async () => {
  const adapter = createCodexAdapter({ demoMode: false, includeDefaultDataPaths: false,
    readLiveUsage: async () => ({ rateLimitResetCredits: { availableCount: 0, credits: [] } }) });
  const result = await adapter.scan({ now: new Date() });
  assert.equal(result.resetCreditAvailableCount, 0);
  assert.deepEqual(result.resetCredits, []);
});

it("falls back gracefully when live usage is unavailable", async () => {
  const adapter = createCodexAdapter({ demoMode: false, includeDefaultDataPaths: false,
    readLiveUsage: async () => { throw new Error("offline"); } });
  const result = await adapter.scan({ now: new Date() });
  assert.equal(result.resetCreditAvailableCount, undefined);
  assert.equal(result.doctorChecks.find(check => check.id === "codex:live-usage")?.status, "info");
});
