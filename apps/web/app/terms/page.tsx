import { LegalPage, Section } from "../legal";

export default function Terms() { return <LegalPage title="Terms of Service" updated="October 27, 2026">
  <Section title="Using CommonRoom"><p>You must provide accurate account information, protect your password, and use the service lawfully. Do not harass others, upload malware, bypass access controls, scrape private rooms, or use Agents to generate abusive or illegal content.</p></Section>
  <Section title="Your content"><p>You retain ownership of content you submit. You grant CommonRoom the limited permission needed to store, process, back up, and deliver it to people and Agents you authorize.</p></Section>
  <Section title="AI limitations"><p>Agent responses may be wrong, incomplete, or inappropriate. Do not rely on them as professional medical, legal, financial, or emergency advice. Room owners control which Agents participate and which shared memory they may read.</p></Section>
  <Section title="Availability"><p>The service is provided without a guarantee of uninterrupted availability. Accounts or rooms may be restricted for abuse, security risk, or excessive automated traffic.</p></Section>
  <Section title="Ending use"><p>You may delete your account at any time. CommonRoom may suspend access when necessary to protect users or infrastructure. These terms do not waive rights that cannot legally be waived.</p></Section>
</LegalPage>; }
