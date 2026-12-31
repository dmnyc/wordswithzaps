import { useCallback, useState } from "react";
import BrandArt from "./BrandArt";
import Modal from "./Modal";
import SlidingTabs from "./motion/SlidingTabs";
import CreatorZapPanel from "./CreatorZapPanel";
import { APP_VERSION, SHORT_COMMIT } from "../version";
import "./AboutModal.css";

const CREATOR_NPUB =
  "npub1aeh2zw4elewy5682lxc6xnlqzjnxksq303gwu2npfaxd49vmde6qcq4nwx";
const GITHUB_URL = "https://github.com/dmnyc/wordswithzaps";
const BREEZ_SDK_VERSION = "0.29.0";

export type AboutTab = "about" | "support";

interface AboutModalProps {
  open: boolean;
  tab: AboutTab;
  onTabChange: (tab: AboutTab) => void;
  walletConnected: boolean;
  onSendZap: (amount: number) => Promise<void>;
  onReportBug: () => void;
  onClose: () => void;
}

/** About and Support (zap to support) in one dialog with two tabs. */
export function AboutModal({
  open,
  tab,
  onTabChange,
  walletConnected,
  onSendZap,
  onReportBug,
  onClose,
}: AboutModalProps) {
  const profileUrl = `https://zap.cooking/user/${CREATOR_NPUB}`;
  const [copied, setCopied] = useState(false);
  const versionString = `Version ${APP_VERSION} (${SHORT_COMMIT})`;

  const handleCopyVersion = useCallback(() => {
    navigator.clipboard.writeText(versionString).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }, [versionString]);

  return (
    <Modal open={open} onClose={onClose} ariaLabel="About Words With Zaps">
      <SlidingTabs
        className="about-tabs"
        tabClassName="about-tab"
        active={tab}
        onChange={onTabChange}
        tabs={[
          { id: "about", label: "About" },
          { id: "support", label: "Support" },
        ]}
      />
      <div className="about-tab-panel" role="tabpanel">
        {tab === "about" ? (
          <div className="about-modal">
            <BrandArt
              name="wwz_logo_stack"
              alt="Words With Zaps"
              className="about-logo"
            />

            <p className="about-description">
              A two-player word game on Nostr with Lightning micropayments.
              Challenge friends, build words, and zap your way to victory.
            </p>

            <div className="about-creator">
              <span>Created by </span>
              <a
                href={profileUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="about-creator-link"
              >
                @thedaniel
              </a>
            </div>

            <div className="about-version">
              <span className="about-version-row">
                {versionString}
                <button
                  type="button"
                  className="about-version-copy"
                  onClick={handleCopyVersion}
                  aria-label="Copy version"
                  title="Copy version"
                >
                  {copied ? "copied" : "copy"}
                </button>
              </span>
              <br />
              Breez SDK {BREEZ_SDK_VERSION}
              <br />
              <a
                href={GITHUB_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="about-source"
              >
                Source code on GitHub
              </a>
            </div>

            <div className="about-links">
              <button type="button" className="about-link" onClick={onReportBug}>
                Report an Issue
              </button>
              <button
                className="about-link about-link-btn"
                onClick={() => onTabChange("support")}
              >
                Zap to Support
              </button>
            </div>
          </div>
        ) : (
          <CreatorZapPanel
            active={open && tab === "support"}
            walletConnected={walletConnected}
            onSent={onClose}
            onSendZap={onSendZap}
          />
        )}
      </div>
    </Modal>
  );
}

export default AboutModal;
