import { add } from "../math/index.mjs";
import { formatDuration } from "../format/index.mjs";

export const summarize = (a, b) => `total=${formatDuration(add(a, b))}`;
export const banner = (name) => `smithers-ci-example: ${name}`;
