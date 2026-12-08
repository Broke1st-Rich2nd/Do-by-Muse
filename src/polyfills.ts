// Buffer polyfill for Vite — must be imported FIRST, before any Solana code
// (ESM imports are hoisted, so setting it at the top of main.tsx is not enough).
import { Buffer } from "buffer";

globalThis.Buffer = Buffer;
