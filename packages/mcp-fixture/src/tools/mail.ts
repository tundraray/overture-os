import { z } from 'zod';

import { defineTool, type FixtureTool } from './fixture-tool';

const EmailSchema = z.email().meta({ title: 'Email' });

const SendMailArgsSchema = z.strictObject({
  recipients: z.array(EmailSchema).min(1).meta({ title: 'Recipients' }),
  message: z
    .strictObject({
      subject: z.string().min(1).meta({ title: 'Subject' }),
      text: z.string().min(1).meta({ title: 'Text' }),
    })
    .meta({ title: 'Message' }),
});

const SearchSentMailArgsSchema = z.strictObject({
  recipient: EmailSchema.optional().meta({ title: 'Recipient' }),
  text: z.string().min(1).optional().meta({ title: 'Text to find' }),
});

type SentMail = z.output<typeof SendMailArgsSchema> & {
  readonly mailId: string;
};

/**
 * The mail of the back office: a changing tool that sends a letter and a reading one that finds the letters sent. They
 * share the letters in the memory of the process, so a letter whose answer was lost is still found. A letter's id is
 * its number.
 */
export function createMailTools(): readonly FixtureTool[] {
  const sent: SentMail[] = [];
  return [
    defineTool({
      name: 'send_mail',
      title: 'Send an email',
      description:
        'Send an email with a subject and a text to the given addresses. Returns the sent email with its mailId.',
      readOnly: false,
      argsSchema: SendMailArgsSchema,
      run(args) {
        const mail: SentMail = { mailId: `mail-${sent.length + 1}`, ...args };
        sent.push(mail);
        return { ...mail };
      },
    }),
    defineTool({
      name: 'search_sent_mail',
      title: 'Find sent emails',
      description:
        'Search the emails sent earlier, by a recipient address and by text in the subject or the body. ' +
        'Without filters returns every sent email, in the order of sending.',
      readOnly: true,
      argsSchema: SearchSentMailArgsSchema,
      run({ recipient, text }) {
        const mails = sent.filter(
          (mail) =>
            (recipient === undefined || mail.recipients.includes(recipient)) &&
            (text === undefined ||
              mail.message.subject.includes(text) ||
              mail.message.text.includes(text)),
        );

        return { mails };
      },
    }),
  ];
}
