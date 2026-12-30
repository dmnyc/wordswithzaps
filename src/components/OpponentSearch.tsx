import { useEffect, useRef, useState } from "react";
import type { NostrProfile } from "../types/nostr";
import { normalizePubkey, searchProfiles } from "../nostr/profiles";
import { OWN_GAME_ERROR } from "../utils/otherPlayer";
import { shortNpub } from "../utils/shortNpub";
import { ZTileLoader } from "./ZTileLoader";
import Nip05 from "./Nip05";
import UserAvatar from "./UserAvatar";
import "./OpponentSearch.css";

interface OpponentSearchProps {
  value: string;
  onChange: (value: string) => void;
  onSelect: (profile: NostrProfile) => void;
  /** You: never offered as an opponent. */
  ownPubkey?: string;
}

export function OpponentSearch({
  value,
  onChange,
  onSelect,
  ownPubkey,
}: OpponentSearchProps) {
  const [results, setResults] = useState<NostrProfile[]>([]);
  const [loading, setLoading] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const trimmedValue = value.trim();
  const typedPubkey = normalizePubkey(trimmedValue);
  const isMe = !!typedPubkey && typedPubkey === ownPubkey;
  const normalizedPubkey = isMe ? null : typedPubkey;

  useEffect(() => {
    let canceled = false;

    if (trimmedValue.length < 3) {
      setResults([]);
      setShowDropdown(false);
      setLoading(false);
      return;
    }

    if (searchTimeoutRef.current) {
      clearTimeout(searchTimeoutRef.current);
    }

    searchTimeoutRef.current = setTimeout(async () => {
      setLoading(true);
      setShowDropdown(true);
      try {
        const profiles = await searchProfiles(trimmedValue, 20);
        if (canceled) return;
        setResults(profiles.filter((p) => p.pubkey !== ownPubkey));
        setSelectedIndex(0);
      } catch (error) {
        if (canceled) return;
        console.error("Opponent search failed:", error);
        setResults([]);
      } finally {
        if (!canceled) {
          setLoading(false);
        }
      }
    }, 300);

    return () => {
      canceled = true;
      if (searchTimeoutRef.current) {
        clearTimeout(searchTimeoutRef.current);
      }
    };
  }, [trimmedValue, ownPubkey]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target as Node) &&
        !inputRef.current?.contains(event.target as Node)
      ) {
        setShowDropdown(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    if (!showDropdown || !dropdownRef.current) return;
    const selected = dropdownRef.current.querySelector(
      `[data-index="${selectedIndex}"]`,
    );
    if (selected) {
      selected.scrollIntoView({ block: "nearest" });
    }
  }, [selectedIndex, showDropdown]);

  const getDisplayName = (profile: NostrProfile) =>
    profile.displayName || profile.name || "Anonymous";

  const handleSelect = (profile: NostrProfile) => {
    onSelect(profile);
    setResults([]);
    setShowDropdown(false);
    setSelectedIndex(0);
  };

  const handleUsePubkey = () => {
    if (!normalizedPubkey) return;
    handleSelect({ pubkey: normalizedPubkey });
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      setShowDropdown(false);
      return;
    }

    if ((!showDropdown || results.length === 0) && event.key === "Enter") {
      if (normalizedPubkey) {
        event.preventDefault();
        handleUsePubkey();
      }
      return;
    }

    if (!showDropdown || results.length === 0) return;

    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % results.length);
        break;
      case "ArrowUp":
        event.preventDefault();
        setSelectedIndex((prev) =>
          prev - 1 < 0 ? results.length - 1 : prev - 1,
        );
        break;
      case "Enter":
        event.preventDefault();
        if (results[selectedIndex]) {
          handleSelect(results[selectedIndex]);
        }
        break;
    }
  };

  const handleClear = () => {
    onChange("");
    setResults([]);
    setShowDropdown(false);
    inputRef.current?.focus();
  };

  return (
    <div className="opponent-search">
      <div className="opponent-search-input">
        <input
          ref={inputRef}
          type="text"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={handleKeyDown}
          onFocus={() => {
            if (trimmedValue.length >= 3) setShowDropdown(true);
          }}
          className="opponent-search-field"
          placeholder="Search by name, npub, or NIP-05"
        />
        <div className="opponent-search-icons">
          {loading && <ZTileLoader size="xs" />}
          {value && (
            <button
              type="button"
              className="opponent-search-clear"
              onClick={handleClear}
              aria-label="Clear search"
            >
              x
            </button>
          )}
        </div>
      </div>

      {showDropdown && trimmedValue.length >= 3 && (
        <div className="opponent-search-dropdown" ref={dropdownRef}>
          {results.length > 0 ? (
            results.map((profile, index) => (
              <button
                key={profile.pubkey}
                type="button"
                data-index={index}
                className={`opponent-search-item ${
                  index === selectedIndex ? "selected" : ""
                }`}
                onClick={() => handleSelect(profile)}
              >
                <UserAvatar
                  src={profile.picture}
                  alt={getDisplayName(profile)}
                  className="opponent-search-avatar"
                />

                <div className="opponent-search-meta">
                  <div className="opponent-search-name">
                    {getDisplayName(profile)}
                  </div>
                  {profile.nip05 && (
                    <Nip05
                      address={profile.nip05}
                      pubkey={profile.pubkey}
                      className="opponent-search-nip05"
                    />
                  )}
                  <div className="opponent-search-pubkey">
                    {shortNpub(profile.pubkey)}
                  </div>
                </div>
              </button>
            ))
          ) : (
            <div className="opponent-search-empty">
              {isMe ? (
                <span>{OWN_GAME_ERROR}</span>
              ) : loading ? (
                <span>Searching...</span>
              ) : normalizedPubkey ? (
                <>
                  <p>No profile found for this pubkey.</p>
                  <button
                    type="button"
                    className="opponent-search-use"
                    onClick={handleUsePubkey}
                  >
                    Use this pubkey
                  </button>
                  <span className="opponent-search-hint">Or press Enter</span>
                </>
              ) : (
                <span>No users found. Try a different search term.</span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default OpponentSearch;
