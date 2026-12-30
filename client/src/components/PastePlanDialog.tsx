import { useEffect, useRef, useState, type FormEvent } from "react";

export type PlanTextStop = {
  name: string;
  note?: string;
  lat?: number;
  lng?: number;
  approximate?: boolean;
};

export type PlanTextResult = {
  title: string;
  /** The city or country the places are in, if known. */
  area?: string;
  stops: PlanTextStop[];
  reader: "ai" | "lines";
};

type PastePlanDialogProps = {
  /** Where to look when the text doesn't name a city. */
  getNear: () => { lat: number; lng: number } | undefined;
  initialText: string;
  onClose: () => void;
  onRead: (result: PlanTextResult, text: string) => void;
};

const MAX_LENGTH = 6000;
const LINES_HINT =
  "We can only read simple lists right now. Put one place on each line, with its city.";

export default function PastePlanDialog({ getNear, initialText, onClose, onRead }: PastePlanDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [text, setText] = useState(initialText);
  const [isReading, setIsReading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => abortRef.current?.abort();
  }, []);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (isReading || text.trim().length < 2) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setIsReading(true);
    setError(null);

    try {
      const response = await fetch("/v1/plan-text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: text.trim(), near: getNear() }),
        signal: controller.signal,
      });
      if (response.status === 429) {
        setError("That's a lot of plans at once. Wait a minute, then try again.");
        return;
      }
      if (!response.ok) throw new Error("Reading failed");

      const result = (await response.json()) as PlanTextResult;
      if (result.stops.some((stop) => stop.lat !== undefined)) {
        onRead(result, text);
      } else if (result.reader === "lines") {
        setError(LINES_HINT);
      } else if (result.stops.length > 0) {
        setError("We couldn't find those places on the map. Try adding the city.");
      } else {
        setError("We couldn't see any places in that. Try adding their names and the city.");
      }
    } catch {
      if (controller.signal.aborted) return;
      setError("Couldn't read your plan. Check your connection and try again.");
    } finally {
      if (!controller.signal.aborted) setIsReading(false);
    }
  };

  return (
    <dialog
      className="paste-dialog"
      ref={dialogRef}
      aria-labelledby="paste-title"
      onClose={onClose}
      onClick={(event) => {
        // Only the dark area around the dialog counts as the dialog itself. Keep typed text safe.
        if (event.target === event.currentTarget && !text.trim()) dialogRef.current?.close();
      }}
    >
      <form onSubmit={handleSubmit}>
        <h2 id="paste-title">Paste your plan</h2>
        <p id="paste-help">A message, a note or an itinerary. We'll find the places and put them in order. Going somewhere new? Mention the city.</p>
        <textarea
          autoFocus
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={MAX_LENGTH}
          readOnly={isReading}
          rows={7}
          placeholder={"Saturday in London: breakfast at Dishoom Covent Garden at 9, then the British Museum, and end at the Churchill Arms"}
          aria-label="Your plan"
          aria-describedby="paste-help"
        />
        {error ? (
          <p className="paste-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="paste-actions">
          <button className="builder-secondary" type="button" onClick={() => dialogRef.current?.close()}>
            Cancel
          </button>
          <button className="builder-primary" type="submit" disabled={isReading || text.trim().length < 2}>
            {isReading ? <span className="builder-spinner" aria-hidden="true" /> : null}
            {isReading ? "Finding places" : "Make my map"}
          </button>
        </div>
        <p className="paste-privacy">AI reads your text and uses your rough location to find the places. We don't keep your text.</p>
      </form>
    </dialog>
  );
}
