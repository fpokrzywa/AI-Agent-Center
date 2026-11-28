import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const scripts = ["playwright.config.cjs", "scripts/check-javascript.mjs"];
for (const directory of ["factory/control-center", "tests"]) {
  for (const file of readdirSync(directory)) {
    if (/\.(?:js|cjs|mjs)$/.test(file)) scripts.push(join(directory, file));
  }
}

function checkScript(args, input) {
  const result = spawnSync(process.execPath, ["--check", ...args], {
    input,
    stdio: ["pipe", "inherit", "inherit"]
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error("JavaScript syntax check failed");
}

for (const script of scripts) {
  console.log("Checking " + script);
  checkScript([script]);
}

const dashboard = "factory/dashboard.html";
const inlineScripts = readFileSync(dashboard, "utf8").matchAll(/<script>([\s\S]*?)<\/script>/gi);
for (const [, script] of inlineScripts) {
  console.log("Checking inline JavaScript in " + dashboard);
  checkScript([], script);
}
