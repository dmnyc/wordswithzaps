import type { BoardTile } from "../types/game";
import type { PracticeDifficulty } from "../prizes/ledger";
import { findAllMoves, type ComputerDecision } from "./MoveFinder";
import { pickHintSquare, type HintSquare } from "./hint";
import { chooseTurn } from "./strongPlayer";
import { WordTrie } from "./WordTrie";

export type PracticeWorkerRequest =
  | {
      type: "init";
      wordsText: string;
    }
  | {
      type: "decide";
      requestId: number;
      board: Record<string, string | BoardTile>;
      rack: string[];
      tileBagLength: number;
      difficulty: PracticeDifficulty;
    }
  | {
      type: "hint";
      requestId: number;
      board: Record<string, string | BoardTile>;
      rack: string[];
    };

export type PracticeWorkerResponse =
  | {
      type: "ready";
      wordCount: number;
      nodeCount: number;
    }
  | {
      type: "decision";
      requestId: number;
      decision: ComputerDecision;
      elapsedMs: number;
    }
  | {
      type: "hint";
      requestId: number;
      square: HintSquare;
    }
  | {
      type: "error";
      requestId?: number;
      message: string;
    };

let trie: WordTrie | null = null;

self.onmessage = (event: MessageEvent<PracticeWorkerRequest>) => {
  const msg = event.data;

  if (msg.type === "init") {
    try {
      trie = WordTrie.fromText(msg.wordsText);
      const response: PracticeWorkerResponse = {
        type: "ready",
        wordCount: trie.wordCount,
        nodeCount: trie.nodeCount,
      };
      self.postMessage(response);
    } catch (err) {
      const response: PracticeWorkerResponse = {
        type: "error",
        message: err instanceof Error ? err.message : "Failed to initialize dictionary trie",
      };
      self.postMessage(response);
    }
    return;
  }

  if (msg.type === "decide" || msg.type === "hint") {
    if (!trie) {
      const response: PracticeWorkerResponse = {
        type: "error",
        requestId: msg.requestId,
        message: "Practice dictionary trie not initialized",
      };
      self.postMessage(response);
      return;
    }

    try {
      if (msg.type === "hint") {
        const response: PracticeWorkerResponse = {
          type: "hint",
          requestId: msg.requestId,
          square: pickHintSquare(findAllMoves(msg.board, msg.rack, trie), msg.board),
        };
        self.postMessage(response);
        return;
      }
      const start = performance.now();
      const decision = chooseTurn(
        msg.board,
        msg.rack,
        msg.tileBagLength,
        msg.difficulty,
        trie,
      );
      const elapsedMs = performance.now() - start;
      const response: PracticeWorkerResponse = {
        type: "decision",
        requestId: msg.requestId,
        decision,
        elapsedMs,
      };
      self.postMessage(response);
    } catch (err) {
      const response: PracticeWorkerResponse = {
        type: "error",
        requestId: msg.requestId,
        message: err instanceof Error ? err.message : "Move finder failed",
      };
      self.postMessage(response);
    }
  }
};
