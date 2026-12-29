import { createServer, type Server } from 'node:net';

export interface Mail {
  from: string;
  to: string[];
  /** The message as it was sent, with its parts decoded. */
  text: string;
}

/** The headers and the plain text of a message, decoded well enough to read its words. */
function readable(data: string): string {
  const cut = data.indexOf('\r\n\r\n');
  const [head, body] = [data.slice(0, cut), data.slice(cut + 4)];
  // The first part is the plain text, the second the same words for programs that show HTML.
  const boundary = /boundary="?([^";\r\n]+)"?/i.exec(head)?.[1];
  if (boundary) return `${head}\n\n${readable(body.split(`--${boundary}\r\n`)[1]!)}`;
  if (/content-transfer-encoding: base64/i.test(head)) return `${head}\n\n${Buffer.from(body, 'base64').toString('utf8')}`;
  if (!/content-transfer-encoding: quoted-printable/i.test(head)) return data;
  const bytes = body.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
  return `${head}\n\n${Buffer.from(bytes, 'latin1').toString('utf8')}`;
}

/** Stands in for smtp.gmail.com: accepts one address with one app password, hangs up after a refusal and keeps what is sent. */
export class MailServer {
  readonly messages: Mail[] = [];
  private server?: Server;

  constructor(
    private readonly address: string,
    public appPassword: string,
  ) {}

  start(port: number) {
    this.server = createServer((socket) => {
      const mail: Mail = { from: '', to: [], text: '' };
      let buffer = '';
      let inData = false;
      let refused = false;
      const say = (line: string) => socket.write(`${line}\r\n`);
      socket.on('error', () => undefined); // the client hung up
      say('220 synthetic mail server');
      socket.on('data', (chunk) => {
        buffer += chunk.toString('latin1');
        for (;;) {
          const end = buffer.indexOf(inData ? '\r\n.\r\n' : '\r\n');
          if (end < 0) return;
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + (inData ? 5 : 2));
          if (refused && !/^QUIT/i.test(line)) return void socket.end(); // no second try, exactly like Google
          if (inData) {
            inData = false;
            this.messages.push({ ...mail, text: readable(line) });
            say('250 kept');
          } else if (/^EHLO/i.test(line)) say('250-synthetic\r\n250 AUTH LOGIN PLAIN XOAUTH2');
          else if (/^AUTH PLAIN /i.test(line)) {
            const [, user, password] = Buffer.from(line.slice(11), 'base64').toString('utf8').split('\0');
            refused = user !== this.address || password !== this.appPassword;
            say(refused ? '535 5.7.8 Username and Password not accepted' : '235 welcome');
          } else if (/^MAIL FROM/i.test(line)) {
            mail.from = line;
            mail.to = [];
            say('250 ok');
          } else if (/^RCPT TO/i.test(line)) {
            mail.to.push(/<([^>]+)>/.exec(line)![1]!);
            say('250 ok');
          } else if (/^DATA/i.test(line)) {
            inData = true;
            say('354 go on');
          } else if (/^QUIT/i.test(line)) {
            say('221 bye');
            socket.end();
          } else say('250 ok');
        }
      });
    }).listen(port, '127.0.0.1');
  }

  stop() {
    this.server?.close();
  }

  to(address: string) {
    return this.messages.filter((m) => m.to.includes(address));
  }
}
