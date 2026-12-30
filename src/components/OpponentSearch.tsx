import { useEffect, useRef, useState } from "react";
import type { NostrProfile } from "../types/nostr";
import { normalizePubkey, searchProfiles } from "../nostr/profiles";
import { OWN_GAME_ERROR } from "../utils/otherPlayer";
import { useSuggestedOpponents } from "../hooks/useSuggestedOpponents";
import { SUGGESTION_REASONS } from "../nostr/players";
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
  /** Offer people to play when the box is opened empty. */
  suggest?: boolean;
}

export function OpponentSearch({
  value,
  onChange,
  onSelect,
  ownPubkey,
  suggest = false,
}: OpponentSearchProps) {
  const [results, setResults] = useState<NostrProfile[]>([]);
  const [loading, setLoading] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);
  /** -1 is nobody: suggestions wait for you to choose. */
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const trimmedValue = value.trim();
  const typedPubkey = normalizePubkey(trimmedValue);
  const [opened, setOpened] = useState(false);
  const suggestions = useSuggestedOpponents(suggest && opened, ownPubkey);
  const suggesting = suggest && !trimmedValue;
  /** The rows on screen: people to play, or search results. */
  const rows = suggesting ? suggestions.map((s) => s.profile) : results;
  const showRows = showDropdown && (suggesting ? rows.length > 0 : trimmedValue.length >= 3);
  const isMe = !!typedPubkey && typedPubkey === ownPubkey;
  const normalizedPubkey = isMe ? null : typedPubkey;

  useEffect(() => {
    let canceled = false;

    if (trimmedValue.length < 3) {
      setResults([]);
      setSelectedIndex(-1);
      // Emptied while typing: back to the suggestions.
      setShowDropdown(
        suggest && !trimmedValue && document.activeElement === inputRef.current,
      );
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
  }, [trimmedValue, ownPubkey, suggest]);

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
    profile.displayName || profile.name || (suggesting ? shortNpub(profile.pubkey) : "Anonymous");

  const handleSelect = (profile: NostrProfile) => {
    onSelect(profile);
    setResults([]);
    setShowDropdown(false);
    setSelectedIndex(-1);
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

    if ((!showRows || rows.length === 0) && event.key === "Enter") {
      if (normalizedPubkey) {
        event.preventDefault();
        handleUsePubkey();
      }
      return;
    }

    if (!showRows || rows.length === 0) return;

    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % rows.length);
        break;
      case "ArrowUp":
        event.preventDefault();
        setSelectedIndex((prev) =>
          prev - 1 < 0 ? rows.length - 1 : prev - 1,
        );
        break;
      case "Enter":
        event.preventDefault();
        if (rows[selectedIndex]) {
          handleSelect(rows[selectedIndex]);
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
            setOpened(true);
            if (suggesting || trimmedValue.length >= 3) setShowDropdown(true);
          }}
          className="opponent-search-field"
          placeholder="Search by name or npub"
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

      {showRows && (
        <div className="opponent-search-dropdown" ref={dropdownRef}>
          {suggesting && <div className="opponent-search-heading">Suggested</div>}
          {rows.length > 0 ? (
            rows.map((profile, index) => (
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
                  {suggesting ? (
                    <div className="opponent-search-reason">
                      {SUGGESTION_REASONS[suggestions[index].reason]}
                    </div>
                  ) : (
                    <>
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
                    </>
                  )}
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
