import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { finishSpotifyConnect } from "../../lib/spotify";

// One trade per code: React runs effects twice in development.
const trades = new Map<string, Promise<string>>();

/** Back from Spotify's sign-in: keeps the tokens and returns to the page you were on. */
export default function SpotifyCallbackPage() {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const code = params.get("code") ?? params.get("error") ?? "";
    let job = trades.get(code);
    if (!job) {
      job = finishSpotifyConnect(params);
      trades.set(code, job);
    }
    let alive = true;
    job.then(
      (back) => alive && navigate(back, { replace: true }),
      (e: unknown) =>
        alive && setError(e instanceof Error ? e.message : "Spotify sign-in failed."),
    );
    return () => {
      alive = false;
    };
  }, [navigate]);
  return (
    <main className="mx-auto max-w-md px-6 py-32 text-center">
      {error ? (
        <>
          <p className="text-paper/80">{error}</p>
          <Link to="/search" className="mt-4 inline-block text-sm text-paper/50 underline hover:text-paper">
            Back to Song Search
          </Link>
        </>
      ) : (
        <p className="text-paper/50">Connecting Spotify…</p>
      )}
    </main>
  );
}
