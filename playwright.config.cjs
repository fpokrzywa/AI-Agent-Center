const { defineConfig } = require("@playwright/test");

const port = process.env.CONTROL_CENTER_TEST_PORT ?? "4173";
if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
  throw new Error("CONTROL_CENTER_TEST_PORT must be a valid TCP port");
}
const baseURL = "http://127.0.0.1:" + port;
const python = process.platform === "win32" ? "python" : "python3";

module.exports = defineConfig({
  testDir: "./tests",
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL,
    browserName: "chromium",
    viewport: { width: 1440, height: 960 },
    reducedMotion: "reduce"
  },
  webServer: {
    command: python + " -m http.server " + port + " --bind 127.0.0.1 --directory factory",
    url: baseURL + "/control-center.html",
    reuseExistingServer: false
  }
});
