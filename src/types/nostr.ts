import type { GameState, PlayerRack } from "./game";

export interface NostrProfile {
  pubkey: string;
  name?: string;
  displayName?: string;
  about?: string; // Bio
  picture?: string;
  banner?: string; // Banner image
  nip05?: string;
  website?: string;
  lud16?: string; // Lightning address
  lud06?: string; // LNURL
}

export interface GameEvent {
  id: string;
  pubkey: string;
  created_at: number;
  kind: 30078;
  tags: string[][];
  content: string; // encrypted GameState JSON
  sig: string;
}

export interface RackEvent {
  id: string;
  pubkey: string;
  created_at: number;
  kind: 30078;
  tags: string[][];
  content: string; // encrypted PlayerRack JSON
  sig: string;
}

export interface DecryptedGameEvent {
  event: GameEvent;
  state: GameState;
}

export interface DecryptedRackEvent {
  event: RackEvent;
  rack: PlayerRack;
}

export interface UserRelayList {
  read: string[];
  write: string[];
  all: string[];
}

export interface Nip65RelayEntry {
  url: string;
  read: boolean;
  write: boolean;
}

export type Nip65Status = "published" | "none" | "unreachable";

export interface Nip65LookupResult {
  status: Nip65Status;
  relays: UserRelayList;
  respondedRelays: number;
}

export const GAME_KIND = 30078;
export const GAME_D_TAG_PREFIX = "wordswithzaps_v1_";
export const RACK_D_TAG_PREFIX = "wordswithzaps_rack_";

// Default relay list - general-purpose relays that accept kind 30078 game events.
// Note: wss://purplepag.es is intentionally excluded because it only indexes
// profile/relay metadata (kinds 0, 3, 10002) and returns empty EOSE for games,
// which can cause NDK to terminate queries before slower relays respond.
export const DEFAULT_RELAYS = [
  "wss://relay.damus.io",
  "wss://relay.primal.net",
  "wss://nos.lol",
  "wss://relay.snort.social",
  "wss://relay.nostr.net",
];

// Metadata/indexer relays used specifically for kind 0 / 10002 / 10050 discovery
// and NIP-65 publication (modeled on Sidecar's NIP65_INDEXER_RELAYS so a single
// indexer outage never breaks relay-list lookup or propagation).
export const METADATA_RELAYS = [
  "wss://purplepag.es",
  "wss://indexer.coracle.social",
  "wss://profiles.nostr1.com",
  "wss://user.kindpag.es",
];

// NIP-65 relay list kind
export const RELAY_LIST_KIND = 10002;

// NIP-17 DM relay preferences kind
export const DM_RELAY_KIND = 10050;

// Gamestr leaderboard (kind 30762)
export const GAMESTR_KIND = 30762;
export const GAMESTR_GAME_ID = "wordswithzaps";
