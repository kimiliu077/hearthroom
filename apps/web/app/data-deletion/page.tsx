import { LegalPage, Section } from "../legal";

export default function DataDeletion() { return <LegalPage title="Data deletion" updated="October 27, 2026">
  <Section title="Delete your account"><p>Sign in, choose <strong>Delete account</strong> in the lower-left account area, and confirm with your password. The action is permanent and immediately revokes active sessions.</p></Section>
  <Section title="What is removed"><p>Your profile, credentials, personal memories, messages you authored, attachments, reactions, saved items, votes, owned Agents, and direct messages you sent are removed. Rooms with no remaining members are deleted.</p></Section>
  <Section title="What may remain"><p>Shared plans, events, and rooms needed by remaining members may stay with your identity replaced by “Deleted user.” Encrypted backups expire through the backup retention schedule and are not used to restore a deliberately deleted account.</p></Section>
  <Section title="Before deletion"><p>Use <strong>Export data</strong> first if you want a personal copy. A room owner should transfer responsibility to another member before leaving an important shared room.</p></Section>
</LegalPage>; }
