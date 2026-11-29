import { readFileSync } from "node:fs";

// The corpus version, read from package.json so there is one place to change it.
// Shown as major.minor in the footer.
const { version } = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
export default version.split(".").slice(0, 2).join(".");
