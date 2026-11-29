import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { createCloudApi, isReauthenticate } from "../api";

describe("the cloud link's routes (contracts/cloud-services.md)", () => {
  it("calls the product API's server routes", async () => {
    const calls: Array<[string, string, unknown]> = [];
    const cloud = createCloudApi(async <T,>(method: string, path: string, body?: unknown) => {
      calls.push([method, path, body]);
      return {} as T;
    });
    await cloud.link();
    await cloud.start();
    await cloud.request("req 1");
    await cloud.cancel("req 1");
    await cloud.paste("ofck_live_x");
    await cloud.setService("storage", true);
    await cloud.rotate();
    await cloud.unlink();
    await cloud.uses();
    await cloud.storageKey();
    await cloud.kept(2);
    expect(calls).toEqual([
      ["GET", "/v1/server/cloud", undefined],
      ["POST", "/v1/server/cloud/link", {}],
      ["GET", "/v1/server/cloud/link/req%201", undefined],
      ["DELETE", "/v1/server/cloud/link/req%201", undefined],
      ["PUT", "/v1/server/cloud/key", { key: "ofck_live_x" }],
      ["PATCH", "/v1/server/cloud", { services: { storage: true } }],
      ["POST", "/v1/server/cloud/key/rotate", undefined],
      ["DELETE", "/v1/server/cloud", undefined],
      ["GET", "/v1/server/cloud/uses", undefined],
      ["GET", "/v1/server/storage-key", undefined],
      ["POST", "/v1/server/storage-key/kept", { version: 2 }],
    ]);
  });

  it("tells a sign-in that is too old for the storage key's download", () => {
    expect(isReauthenticate(new ApiError("api", 403, "forbidden", "Sign in again", { error: { code: "forbidden", message: "Sign in again", reason: "reauthenticate" } }))).toBe(true);
    expect(isReauthenticate(new ApiError("api", 403, "forbidden", "No", { error: { code: "forbidden", message: "No" } }))).toBe(false);
  });
});
