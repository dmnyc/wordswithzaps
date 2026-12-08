/**
 * Dev-only playground for the game screen layout. Open with ?demo=layout on
 * the dev server. Renders the real menu bar, scoreboard, board, rack, controls,
 * and a toast with fake data, so board scaling and toast placement can be
 * checked at any window size. Nothing touches relays.
 *
 *   &toast=0   hide the toast
 *   &turn=me   show the "Play Turn" state instead of waiting
 */
import NavBar from "../components/NavBar";
import ScoreBoard from "../components/ScoreBoard";
import Board from "../components/Board";
import Rack from "../components/Rack";
import ZoomableBoard from "../components/ZoomableBoard";
import GameControls from "../components/GameControls";
import AppToast from "../components/motion/AppToast";
import "../components/GameView.css";

const ME = "a".repeat(64);
const OPPONENT = "b".repeat(64);
const BOARD: Record<string, string> = {
  "4,7": "K",
  "5,7": "I",
  "6,7": "T",
  "7,7": "E",
  "3,8": "B",
  "4,8": "A",
  "5,8": "S",
  "6,8": "E",
};
const noop = () => {};

export default function LayoutDemo() {
  const params = new URLSearchParams(window.location.search);
  const showToast = params.get("toast") !== "0";
  const myTurn = params.get("turn") === "me";

  return (
    <div className="app game-mode">
      <NavBar
        user={null}
        onDisconnect={noop}
        onBackToLobby={noop}
        onOpenAbout={noop}
        onOpenWalletSettings={noop}
        walletConnected
        walletBalance={21000}
        walletType="spark"
        connectionMethod="nip07"
        relayCount={5}
        collapsible
      />
      <div className="game-view">
        <div className="game-header">
          <ScoreBoard
            player1={{ pubkey: OPPONENT, score: 52, isActive: !myTurn }}
            player2={{ pubkey: ME, score: 19, isActive: myTurn }}
            tilesRemaining={77}
            currentUserPubkey={ME}
            walletConnected
            onShowRules={noop}
            onShowRelays={noop}
            onShowThread={noop}
            threadPostCount={3}
            onRefresh={noop}
            onShare={noop}
            onForfeit={noop}
            onBackToLobby={noop}
          />
        </div>
        <ZoomableBoard gameId="layout-demo">
          <Board
            board={BOARD}
            pendingPlacements={[]}
            selectedTileIndex={null}
            onPlaceTile={noop}
            onRemoveTile={noop}
            onMoveTile={noop}
            disabled={!myTurn}
          />
        </ZoomableBoard>
        <Rack
          tiles={["U", "I", "E", "BLANK", "S", "O", "I"]}
          selectedTile={null}
          onSelectTile={noop}
          onReturnTile={noop}
          onReorder={noop}
          disabled={!myTurn}
        />
        <GameControls
          canPlay={false}
          canPass={myTurn}
          canExchange={myTurn}
          isLoading={false}
          isMyTurn={myTurn}
          gameOver={false}
          onPlay={noop}
          onPass={noop}
          onExchange={noop}
          onClear={noop}
          onShuffle={noop}
        />
      </div>
      {showToast && (
        <AppToast
          message="Posting your move to the game thread…"
          tone="info"
          closing={false}
        />
      )}
    </div>
  );
}
