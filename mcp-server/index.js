#!/usr/bin/env node
/**
 * UnlockPDF MCP Server
 * Allows AI agents (Claude, etc.) to unlock PDFs via unlockpdf.dev
 *
 * Install: npm install
 * Run:     node index.js
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import fs from "fs";
import path from "path";
import FormData from "form-data";
import fetch from "node-fetch";

const API_BASE = "https://unlockpdf.dev";

// ── Server setup ──────────────────────────────────────────────────────────────

const server = new Server(
  {
    name: "unlockpdf",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// ── Tool definitions ──────────────────────────────────────────────────────────

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "check_usage",
        description:
          "Check remaining free PDF unlocks for today and payment details. Call this before unlocking to know if payment is needed.",
        inputSchema: {
          type: "object",
          properties: {},
          required: [],
        },
      },
      {
        name: "unlock_pdf",
        description:
          "Remove password protection from a PDF file. Supports PDFs with open passwords and owner-restricted PDFs. Free tier: 10 unlocks/day. After that: $0.05 USDC via x402 on Base network.",
        inputSchema: {
          type: "object",
          properties: {
            file_path: {
              type: "string",
              description:
                "Absolute path to the PDF file on the local filesystem.",
            },
            password: {
              type: "string",
              description:
                "The PDF password if known. Leave empty to attempt without password (works for owner-restricted PDFs).",
            },
            output_path: {
              type: "string",
              description:
                "Where to save the unlocked PDF. Defaults to same directory as input with '_unlocked' suffix.",
            },
            payment_signature: {
              type: "string",
              description:
                "x402 signed payment payload (base64). Only needed after free tier is exhausted.",
            },
          },
          required: ["file_path"],
        },
      },
    ],
  };
});

// ── Tool handlers ─────────────────────────────────────────────────────────────

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  if (name === "check_usage") {
    return await checkUsage();
  }

  if (name === "unlock_pdf") {
    return await unlockPdf(args);
  }

  throw new Error(`Unknown tool: ${name}`);
});

// ── check_usage ───────────────────────────────────────────────────────────────

async function checkUsage() {
  try {
    const res = await fetch(`${API_BASE}/api/info`);
    const data = await res.json();

    const remaining = data.free_tier?.remaining_today ?? 0;
    const limit = data.free_tier?.limit ?? 10;
    const price = data.paid_tier?.price ?? "0.05 USDC";
    const network = data.paid_tier?.network ?? "base-mainnet";
    const payTo = data.paid_tier?.pay_to ?? "";

    return {
      content: [
        {
          type: "text",
          text: [
            `UnlockPDF.dev Usage:`,
            `• Free unlocks remaining today: ${remaining}/${limit}`,
            `• After free tier: ${price} per unlock via x402`,
            `• Payment network: ${network}`,
            `• Pay to wallet: ${payTo}`,
            `• How: POST /api/unlock → receive 402 → pay → retry with X-Payment header`,
          ].join("\n"),
        },
      ],
    };
  } catch (err) {
    return {
      content: [{ type: "text", text: `Error checking usage: ${err.message}` }],
      isError: true,
    };
  }
}

// ── unlock_pdf ────────────────────────────────────────────────────────────────

async function unlockPdf(args) {
  const { file_path, password, output_path, payment_signature } = args;

  // Validate file exists
  if (!fs.existsSync(file_path)) {
    return {
      content: [{ type: "text", text: `File not found: ${file_path}` }],
      isError: true,
    };
  }

  // Validate it's a PDF
  if (!file_path.toLowerCase().endsWith(".pdf")) {
    return {
      content: [{ type: "text", text: `File must be a PDF: ${file_path}` }],
      isError: true,
    };
  }

  // Build form data
  const form = new FormData();
  form.append("pdf_file", fs.createReadStream(file_path), {
    filename: path.basename(file_path),
    contentType: "application/pdf",
  });

  if (password) {
    form.append("password", password);
  }

  // Build headers
  const headers = { ...form.getHeaders() };
  if (payment_signature) {
    headers["X-Payment"] = payment_signature;
  }

  try {
    const res = await fetch(`${API_BASE}/api/unlock`, {
      method: "POST",
      body: form,
      headers,
    });

    // Handle payment required
    if (res.status === 402) {
      const data = await res.json().catch(() => ({}));
      const paymentRequired = res.headers.get("X-Payment-Required") || "";

      return {
        content: [
          {
            type: "text",
            text: [
              `Payment required — free tier exhausted.`,
              `Amount: ${data.amount || "0.05"} ${data.asset || "USDC"}`,
              `Network: ${data.network || "base-mainnet"}`,
              `Pay to: ${data.payTo || ""}`,
              ``,
              `To pay:`,
              `1. Send ${data.amount || "0.05"} USDC on Base to ${data.payTo || ""}`,
              `2. Get the signed payment payload`,
              `3. Call unlock_pdf again with payment_signature parameter`,
              ``,
              `X-Payment-Required header (for x402 clients): ${paymentRequired}`,
            ].join("\n"),
          },
        ],
        isError: false,
      };
    }

    // Handle wrong/missing password
    if (res.status === 422) {
      const data = await res.json().catch(() => ({}));
      const detail = data.detail || "";

      if (detail === "WRONG_PASSWORD") {
        return {
          content: [
            {
              type: "text",
              text: "Incorrect password. Please check the password and try again.",
            },
          ],
          isError: true,
        };
      }

      if (detail === "PASSWORD_REQUIRED") {
        return {
          content: [
            {
              type: "text",
              text: "This PDF is password protected. Please provide the password and try again.",
            },
          ],
          isError: true,
        };
      }

      return {
        content: [{ type: "text", text: `Could not unlock PDF: ${detail}` }],
        isError: true,
      };
    }

    // Handle other errors
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return {
        content: [
          {
            type: "text",
            text: `API error (${res.status}): ${data.detail || "Unknown error"}`,
          },
        ],
        isError: true,
      };
    }

    // Success — save the unlocked PDF
    const pdfBuffer = await res.buffer();

    const inputName = path.basename(file_path, ".pdf");
    const inputDir = path.dirname(file_path);
    const savePath =
      output_path || path.join(inputDir, `${inputName}_unlocked.pdf`);

    fs.writeFileSync(savePath, pdfBuffer);

    return {
      content: [
        {
          type: "text",
          text: [
            `PDF unlocked successfully!`,
            `Saved to: ${savePath}`,
            `Original: ${file_path}`,
            `Size: ${(pdfBuffer.length / 1024).toFixed(1)} KB`,
          ].join("\n"),
        },
      ],
    };
  } catch (err) {
    return {
      content: [{ type: "text", text: `Request failed: ${err.message}` }],
      isError: true,
    };
  }
}

// ── Start server ──────────────────────────────────────────────────────────────

const transport = new StdioServerTransport();
await server.connect(transport);
console.error("UnlockPDF MCP server running...");
