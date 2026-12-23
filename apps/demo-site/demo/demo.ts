/** The website, the server of the chat and its worker, together. The demo and the browser tests start from here. */
import { brightHome, readConfig, start, type Demo, type DemoBusiness } from "@ai-agents/server";
import { buildWidget } from "@ai-agents/widget/build";
import type { Chat } from "./page.ts";
import { paced } from "./paced.ts";
import { openSite } from "./site.ts";

export interface RunningDemo {
  site: string;
  server: string;
  demo: Demo;
  /** Changes where the page looks for the chat. */
  connect: (chat: Chat) => void;
  stop: () => Promise<void>;
}

export interface DemoOptions {
  /** 0 is any that is free. */
  sitePort?: number;
  serverPort?: number;
  /** Between two words. A mock answers at once, and a real model does not. */
  wordMs?: number;
  business?: DemoBusiness;
}

export async function startDemo({ sitePort = 0, serverPort = 0, wordMs = 35, business = brightHome }: DemoOptions = {}): Promise<RunningDemo> {
  const { script } = await buildWidget();
  const site = await openSite(sitePort);
  try {
    const config = readConfig({ PORT: String(serverPort), LOG_LEVEL: process.env.LOG_LEVEL ?? "error" });
    const { url = "", demo, stop } = await start(config, { origins: [site.url], widget: script, business: { ...business, model: () => paced(business.model(), wordMs) } });
    if (demo === undefined) throw new Error("The demo business was not created");
    site.connect({ server: url, key: demo.widgetKey });
    return {
      site: site.url,
      server: url,
      demo,
      connect: site.connect,
      stop: async () => {
        await Promise.all([site.stop(), stop()]);
      },
    };
  } catch (cause) {
    await site.stop();
    throw cause;
  }
}
