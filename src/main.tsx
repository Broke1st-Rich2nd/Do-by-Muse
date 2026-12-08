import "./polyfills";
import "./index.css";

void import("./App").then(({ mount }) => mount());
