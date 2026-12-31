// @vitest-environment node
import http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { fetchUrl, pinnedLookup } from "./fetchUrl";

describe("connecting to a checked address", () => {
  it.each([true, false])("reaches the server when Node picks between addresses: %s", async (autoSelectFamily) => {
    const server = http.createServer((_request, response) => response.end("ok"));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const status = await new Promise((resolve, reject) => {
      http.get({ host: "checked.test", port, autoSelectFamily, agent: false, lookup: pinnedLookup([{ address: "127.0.0.1", family: 4 }]) } as http.RequestOptions,
        (response) => { response.resume(); resolve(response.statusCode); }).on("error", reject);
    }).finally(() => server.close());
    expect(status).toBe(200);
  });
});

describe("safe fetch deadline", () => {
  it("bounds DNS resolution before a socket exists", async () => {
    await expect(fetchUrl("https://example.com", {
      totalTimeoutMs: 10,
      resolver: () => new Promise(() => undefined),
    })).rejects.toMatchObject({ code: "total_timeout" });
  });
});
