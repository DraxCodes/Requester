/**
 * Schema barrel.
 *
 * The only shared schema file. Each lane owns exactly one module beneath it, so
 * two lanes never edit the same table definition. Foundation owns this file.
 */
export * from "./auth";
export * from "./foundation";
export * from "./library";
export * from "./media";
export * from "./requests";
export * from "./vault";