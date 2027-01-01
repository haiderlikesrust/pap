/** Starts the game, or only the "coin isn't out yet" page while live mode has no coin. */
import { config } from "./config.ts";

await import(config.waiting ? "./soon.ts" : "./game.ts");
