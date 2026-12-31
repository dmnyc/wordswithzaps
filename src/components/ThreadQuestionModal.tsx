import { useSyncExternalStore } from "react";
import {
  answerAboutThread,
  isAskingAboutThread,
  subscribeThreadQuestion,
} from "../stores/threadQuestionStore";
import Modal from "./Modal";
import "./AnonymousModals.css";

/** Too few relays answered to say whether this game already has a thread. */
export default function ThreadQuestionModal() {
  const open = useSyncExternalStore(subscribeThreadQuestion, isAskingAboutThread);
  return (
    <Modal
      open={open}
      title="Thread didn't load"
      onClose={() => answerAboutThread("cancel")}
      footer={
        <div className="wwz-modal-actions">
          <button className="wwz-modal-btn" type="button" onClick={() => answerAboutThread("new")}>
            Post as new
          </button>
          <button
            className="wwz-modal-btn primary"
            type="button"
            onClick={() => answerAboutThread("retry")}
          >
            Try again
          </button>
        </div>
      }
    >
      <p className="anon-modal-text">Your post is waiting for it.</p>
    </Modal>
  );
}
