import type { ReactNode } from "react";
import { Footer } from "../../components/shell";
import { Eyebrow } from "../../components/ui";
import { UPLOAD_TERMS } from "../../lib/upload-consent";

// Plain-language starter text, not legal advice: have a lawyer review it before charging users.
// Written for a free beta run from Morocco (Loi 09-08 on personal data, Loi 2-00 on copyright).
// Before launch: replace CONTACT with an address the team reads, and file the CNDP declaration
// (and the authorisation for transfers abroad) at cndp.ma, then name its number in the privacy policy.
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
      <p>
        Sonoscope is a free beta made by a small team based in Morocco. By using it you agree to these terms. If you
        don't agree, please don't use it.
      </p>
      <h2>A free beta</h2>
      <p>
        Sonoscope is free during the beta and we don't take payments. It is a first version: some features, such as
        Blend, are marked Beta, results can be wrong, and features may change or stop without notice.
      </p>
      <h2 id="uploads">Upload agreement</h2>
      <p>Before your first upload you accept this agreement. By uploading audio to Sonoscope, you agree that:</p>
      <ol className="list-decimal space-y-2 pl-5">
        {UPLOAD_TERMS.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ol>
      <h2>Your account</h2>
      <p>Keep your password safe. You are responsible for activity on your account. We may suspend accounts that break these terms.</p>
      <h2>Copyright and takedowns</h2>
      <p>
        We respect the rights of artists, songwriters and labels. If you believe something on Sonoscope infringes your
        rights, email {CONTACT} with: the work concerned, where it appears on Sonoscope, proof that you own the rights or
        act for their owner, and how to reach you. We will remove it promptly. Accounts that infringe repeatedly are
        closed.
      </p>
      <h2>Third-party services</h2>
      <p>
        Song search, 30-second previews, cover art, song info and lyrics come from third-party services (such as Deezer,
        iTunes, Genius, Wikipedia and LRCLIB) and belong to their owners. They are shown so you can find and preview
        songs, not to download or reuse. Full songs through Spotify play with your own Spotify Premium account, under
        Spotify's terms.
      </p>
      <h2>AI</h2>
      <p>
        To pick loops, Sonoscope may send an AI model (Google Gemini or Anthropic Claude) the measurements it took from a
        track, such as tempo, key and how loud each stem is in each bar. Your audio itself is not sent to them.
      </p>
      <h2>No warranty</h2>
      <p>
        Sonoscope is provided "as is". Analysis results (tempo, key, loops) are estimates and may be wrong. We are not
        liable for losses from using the service, to the extent the law allows.
      </p>
      <h2>Law</h2>
      <p>
        These terms are governed by the law of the Kingdom of Morocco. This does not take away any protection the law of
        your own country gives you as a consumer.
      </p>
      <h2>Changes</h2>
      <p>
        We may update these terms. When the upload agreement changes, you'll be asked to accept it again before your
        next upload.
      </p>
      <h2>Contact</h2>
      <p>{CONTACT}</p>
    </Doc>
  );
}

export function PrivacyPage() {
  return (
    <Doc eyebrow="Legal" title="Privacy policy">
      <p>
        This policy follows Moroccan Law 09-08 on the protection of personal data. Where the GDPR applies to you (for
        example, if you live in the European Union), you have its rights too.
      </p>
      <h2>Who is responsible</h2>
      <p>The Sonoscope team, based in Morocco. Contact: {CONTACT}.</p>
      <h2>What we collect</h2>
      <ul className="list-disc space-y-2 pl-5">
        <li>Your email and a hashed password when you sign up.</li>
        <li>The audio you upload. It is deleted within an hour unless you save a loop.</li>
        <li>The loops and stems you save, until you delete them.</li>
        <li>Anonymous usage analytics (PostHog) about which pages and features are used.</li>
        <li>
          In your browser only: your preferences, that you accepted the upload agreement, and, if you connect Spotify,
          your Spotify sign-in.
        </li>
      </ul>
      <p>We take no payments during the beta, so we hold no payment details.</p>
      <h2>Why</h2>
      <p>
        To run your account, process your audio, show your library and improve the product. We do not sell your data
        or use your audio to train AI models.
      </p>
      <h2>Who processes it, and where</h2>
      <p>
        Our servers and database host (Render), saved audio storage (Cloudinary), analytics (PostHog), and the AI
        providers that pick loops (Google, Anthropic), which receive measurements of a track and never your account
        details or audio. Each processes data under its own privacy policy. These providers are outside Morocco, so your
        data is transferred abroad to them.
      </p>
      <h2>Your rights</h2>
      <p>
        You can ask to access, correct or delete your data, or object to its use, at any time by emailing {CONTACT}. You
        can also complain to Morocco's data protection authority, the CNDP (cndp.ma).
      </p>
      <h2>Children</h2>
      <p>Sonoscope is not meant for children under 16.</p>
    </Doc>
  );
}
