import { serveApart } from "../src/apart/index.ts";

type Order = "echo" | "fail" | "crash" | "hang" | "memory";

serveApart<Order, string>(
  async (order) => {
    if (order === "fail") throw new Error("inside");
    if (order === "crash") process.exit(3);
    if (order === "hang") await new Promise(() => setInterval(() => undefined, 1000));
    if (order === "memory") {
      const kept: number[][] = [];
      for (;;) kept.push(Array.from({ length: 100_000 }, (_, index) => index));
    }
    return order;
  },
  () => "it did not work",
);
