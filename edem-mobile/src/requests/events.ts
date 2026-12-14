// A tiny signal: "the donor's requests changed, reload them". A push arriving, or an answer
// given on the detail screen, tells the list to refresh.
type Listener = () => void;

const listeners = new Set<Listener>();

export function onRequestsChanged(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function notifyRequestsChanged(): void {
  listeners.forEach((listener) => listener());
}
