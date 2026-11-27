import fs from "node:fs";
import path from "node:path";

const roots = ["packages"];
let checked = 0;
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith(".mjs")) {
      const src = fs.readFileSync(full, "utf8");
      if (src.includes("console.log(")) {
        console.error(`Lint error in ${full}: unexpected console.log`);
        process.exit(1);
      }
      checked++;
    }
  }
}
for (const r of roots) walk(r);
console.log(`lint: ${checked} package files ok`);
