import type { ReactNode } from "react";
import { Footer } from "../../components/shell";
import { Eyebrow } from "../../components/ui";

// Plain-language starter text, not legal advice: have a lawyer review it before charging users.
// Replace CONTACT with a real address before launch.
const CONTACT = "sonoscope@gmail.com";
const UPDATED = "December 2026";

function Doc({ eyebrow, title, children }: { eyebrow: string; title: string; children: ReactNode }) {
  return (
    <>
      <section className="container-page pb-20 pt-12 sm:pt-16">
        <div className="mx-auto max-w-2xl space-y-4 text-sm leading-7 text-paper/70 [&_h2]:pt-4 [&_h2]:text-lg [&_h2]:font-medium [&_h2]:text-paper">
          <Eyebrow>{eyebrow}</Eyebrow>
          <h1 className="text-4xl font-medium tracking-[-.04em] text-paper">{title}</h1>
          <p className="text-xs text-paper/40">Last updated {UPDATED}</p>
          {children}
        </div>
      </section>
      <Footer />
    </>
  );
}

export function TermsPage() {
  return (
    <Doc eyebrow="Legal" title="Terms of use">
      <p>By using Sonoscope you agree to these terms.</p>
      <h2>Your uploads</h2>
      <p>
        Only upload audio you own or have permission to use. You are responsible for what you upload and for how you use
        the stems, loops and samples you make. Sonoscope does not give you any rights to a song you don't already have.
      </p>
      <h2>Your account</h2>
      <p>Keep your password safe. You are responsible for activity on your account. We may suspend accounts that break these terms.</p>
      <h2>Copyright and takedowns</h2>
      <p>
        If you believe content on Sonoscope infringes your copyright, email {CONTACT} with the link and proof of
        ownership. We will remove it promptly.
      </p>
      <h2>Third-party data</h2>
      <p>
        Song search, cover art, song info and lyrics come from third-party services (such as Deezer, iTunes, Genius,
        Wikipedia and LRCLIB) and belong to their owners.
      </p>
      <h2>No warranty</h2>
      <p>
        Sonoscope is provided "as is". Analysis results (tempo, key, loops) are estimates and may be wrong. We are not
        liable for losses from using the service, to the extent the law allows.
      </p>
      <h2>Contact</h2>
      <p>{CONTACT}</p>
    </Doc>
  );
}

export function PrivacyPage() {
  return (
    <Doc eyebrow="Legal" title="Privacy policy">
      <h2>What we collect</h2>
      <p>
        Your email and a hashed password when you sign up; the audio you upload and the loops and stems you save; and
        anonymous usage analytics (PostHog) about which pages and features are used.
      </p>
      <h2>How we use it</h2>
      <p>To run your account, process your audio, show your library, handle billing, and improve the product. We do not sell your data.</p>
      <h2>Where it lives</h2>
      <p>
        Account data is stored in our database host, saved audio on Cloudinary, payments are handled by Stripe, and
        analytics by PostHog. Each processes data under its own privacy policy.
      </p>
      <h2>Your audio</h2>
      <p>Saved audio is tied to your account. Delete a saved loop and its files are removed.</p>
      <h2>Your rights</h2>
      <p>You can ask us to access, correct or delete your data at any time by emailing {CONTACT}.</p>
    </Doc>
  );
}
