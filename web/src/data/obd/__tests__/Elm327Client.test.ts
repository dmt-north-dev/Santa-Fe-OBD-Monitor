import { describe, expect, it } from "vitest";
import { Elm327Client, assertReadOnlyCommand, assertValidHeader } from "../Elm327Client";
import type { ObdTransport } from "../../transport/ObdTransport";

describe("Elm327Client read-only guard", () => {
  it("blocks Mode 04 clear DTC and other mutating OBD/UDS services", () => {
    for (const cmd of ["04", "04 00", " 0401 ", "2E F1 90 00", "31 01", "11", "14 FF"]) {
      expect(() => assertReadOnlyCommand(cmd)).toThrow(/read-only/i);
    }
  });

  it("blocks read-only modes outside the allowlist (07, 05, 08)", () => {
    for (const cmd of ["07", "05", "08", "0A", "27 01"]) {
      expect(() => assertReadOnlyCommand(cmd)).toThrow(/read-only/i);
    }
  });

  it("allows read-only modes and AT configuration commands", () => {
    for (const cmd of ["03", "010C", "010B", "2101", "21A0", "0200", "0902", "220101", "ATZ", "AT SP 6", "ATSH 7E0"]) {
      expect(() => assertReadOnlyCommand(cmd)).not.toThrow();
    }
  });

  it("blocks multi-line injection where a second line smuggles a forbidden command", () => {
    for (const cmd of ["010D\r04", "010D\n04", "03\r\n2F 00", "010C\n14 FF", "ATZ\r04"]) {
      expect(() => assertReadOnlyCommand(cmd)).toThrow(/read-only/i);
    }
  });

  it("rejects empty commands and whitespace-only payloads", () => {
    expect(() => assertReadOnlyCommand("   ")).toThrow();
    expect(() => assertReadOnlyCommand("\r\n")).toThrow();
  });

  it("rejects malformed headers and accepts 3-hex-digit headers", () => {
    expect(() => assertValidHeader("7E0")).not.toThrow();
    expect(() => assertValidHeader(" 7e0 ")).not.toThrow();
    for (const header of ["", "7E", "7E00", "7G0", "AT", "7E0\r04"]) {
      expect(() => assertValidHeader(header)).toThrow();
    }
  });

  it("rejects invalid header in queryPid without touching the transport", async () => {
    const transport: ObdTransport = {
      isConnected: () => true,
      subscribeConnection: () => () => {},
      connect: async () => {},
      disconnect: async () => {},
      write: async () => {},
      readUntilPrompt: async () => "OK\r>",
    };
    const client = new Elm327Client(() => transport);
    await expect(client.queryPid("7E0\r04", "010C")).rejects.toThrow(/Недопустимый заголовок/);
    await expect(client.setHeader("04")).rejects.toThrow(/Недопустимый заголовок/);
  });

  it("uses atomic transport.transact() when available instead of separate write+read", async () => {
    const calls: string[] = [];
    const transport: ObdTransport = {
      isConnected: () => true,
      subscribeConnection: () => () => {},
      connect: async () => {},
      disconnect: async () => {},
      write: async (cmd) => {
        calls.push(`write:${cmd}`);
      },
      readUntilPrompt: async () => {
        calls.push("read");
        return "OK\r>";
      },
      transact: async (cmd) => {
        calls.push(`transact:${cmd}`);
        return cmd.startsWith("ATSH") ? "OK\r>" : "7E8 04 41 0C 0B B8\r>";
      },
    };
    const client = new Elm327Client(() => transport);
    const resp = await client.queryPid("7E0", "010C");
    expect(resp).toBe("7E8 04 41 0C 0B B8");
    expect(calls).toEqual(["transact:ATSH 7E0\r", "transact:010C\r"]);
  });
});
