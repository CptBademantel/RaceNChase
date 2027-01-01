/** Who runs a server. This comes from its settings and never from the code, which everybody can read. */
export interface Operator {
  readonly name: string;
  /** Line by line. */
  readonly address: readonly string[];
  readonly email: string;
  /** The company whose machine the game runs on, or null for a machine of one's own. */
  readonly hoster: string | null;
}

const CHARACTERS: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const safe = (text: string): string => text.replace(/[&<>"']/g, (c) => CHARACTERS[c]!);

const STYLE = 'body{margin:0 auto;max-width:42rem;padding:1.5rem 1.25rem 4rem;font:1rem/1.6 system-ui,sans-serif;color:#e8e8f4;background:#12121f}a{color:#b9a5ff}h1{font-size:1.6rem}h2{font-size:1.15rem;margin-top:2rem}h3{font-size:1rem;margin-bottom:0}hr{margin:3rem 0;border:0;border-top:1px solid #44445f}';

const pageOf = (title: string, body: string): string => `<!doctype html>
<html lang="de">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} - Race n Chase</title><style>${STYLE}</style></head>
<body><p><a href="/">Race n Chase</a></p>${body}</body>
</html>
`;

const contact = ({ name, address, email }: Operator): string =>
  `<p>${[name, ...address].map(safe).join('<br>')}</p><p>E-Mail: <a href="mailto:${safe(email)}">${safe(email)}</a></p>`;

const imprint = (o: Operator): string => pageOf('Impressum', `
<h1>Impressum</h1>
<p>Angaben gemäß § 5 DDG</p>
${contact(o)}
<p>Rechtswidrige Inhalte können an diese Adresse gemeldet werden. Wer angemeldet ist, kann Nachrichten und Namen auch direkt im Spiel melden.</p>
<div lang="en"><h2>In English</h2>
<p>The person above runs this server. Report illegal content to the email address. Players who are logged in can also report messages and names in the game.</p></div>`);

const privacy = (o: Operator): string => pageOf('Datenschutz', `
<p><a href="#en" lang="en">In English</a></p>
<h1>Datenschutzerklärung</h1>
<h2>Verantwortlich</h2>
${contact(o)}
<h2>Kurz gesagt</h2>
<p>Das Spiel braucht keine E-Mail-Adresse und keinen echten Namen. Es gibt keine Werbung, keine Statistik über Besucher, keine Cookies und keine Inhalte von anderen Anbietern.</p>
<h2>Was gespeichert wird und warum</h2>
<h3>Spielen ohne Konto</h3>
<p>Eine zufällige Kennung des Browsers, die eingegebenen Namen, die Rennen und Turniere mit allen Zügen und die Bestzeiten. Ohne das könnte niemand ein Rennen fortsetzen. Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO.</p>
<h3>Spielen mit Konto</h3>
<p>Zusätzlich der Name des Kontos, die PIN als Prüfwert, aus dem sie sich nicht direkt ablesen lässt, angemeldete Geräte und falsche PIN-Eingaben, Einstellungen, Freunde, Einladungen, Wertungen, Garage, gezeichnete Strecken und Chat-Nachrichten. Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO.</p>
<h3>Meldungen</h3>
<p>Wer eine Nachricht oder einen Namen meldet, wird mit der Meldung und einer Kopie des Gemeldeten gespeichert, damit die Verwaltung des Servers dagegen vorgehen kann. Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO, das berechtigte Interesse an einem sicheren Spiel.</p>
<h3>IP-Adresse</h3>
<p>Sie ist nötig, um die Seite auszuliefern. Der Server merkt sie sich außerdem im Arbeitsspeicher, um Missbrauch zu begrenzen, etwa das Ausprobieren von PINs. In die Datenbank kommt sie nicht, und Zugriffe werden nicht protokolliert. Nur in Fehlermeldungen des Webservers kann sie stehen, die laufend überschrieben werden. Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO, das berechtigte Interesse an einem sicheren Betrieb.</p>
<h3>Im Browser</h3>
<p>Der Browser speichert die Kennung, die Anmeldung, zuletzt benutzte Namen, Einstellungen, angefangene Zeichnungen und was im Chat gelesen ist. Das ist für das Spiel unbedingt erforderlich (§ 25 Abs. 2 Nr. 2 TDDDG). Wer die Daten der Website im Browser löscht, löscht auch das.</p>
<h2>Wer es sehen kann</h2>
<p>Namen, Rennen und Chat-Nachrichten sehen andere Besucher. Wer ein Rennen in der Liste sehen darf, entscheidet, wer es eröffnet. Freunde sehen, wer online ist, und die gezeichneten Strecken des anderen. ${o.hoster === null ? 'An andere wird nichts weitergegeben.' : `Der Server steht bei ${safe(o.hoster)}. Das Unternehmen verarbeitet die Daten im Auftrag. An andere wird nichts weitergegeben.`}</p>
<h2>Wie lange es bleibt</h2>
<p>Ein Konto bleibt, bis es im Fenster des Kontos gelöscht wird. Damit verschwinden Name, PIN, Freunde, Wertungen, Bestzeiten, Garage, Chat-Nachrichten und Meldungen. Rennen mit anderen und gezeichnete Strecken bleiben ohne den Namen. Rennen, in denen niemand ein Konto hatte, werden 30 Tage nach dem letzten Zug gelöscht, Bestzeiten ohne Konto nach einem Jahr und unbearbeitete Meldungen nach 90 Tagen. Turniere bleiben. Sicherungskopien enthalten Gelöschtes noch, bis neuere sie ersetzen.</p>
<h2>Rechte</h2>
<p>Es besteht ein Recht auf Auskunft, Berichtigung, Löschung, Einschränkung der Verarbeitung, Datenübertragbarkeit und Widerspruch gegen eine Verarbeitung nach Art. 6 Abs. 1 lit. f DSGVO. Eine E-Mail an die Adresse oben genügt. Außerdem kann sich jeder bei einer Aufsichtsbehörde für den Datenschutz beschweren. Niemand ist verpflichtet, Daten anzugeben, aber ohne einen Namen lässt sich nicht spielen. Automatisierte Entscheidungen mit rechtlicher Wirkung gibt es nicht.</p>
<hr>
<div lang="en" id="en">
<h1>Privacy</h1>
<p>This is a translation. The person named above is responsible.</p>
<h2>In short</h2>
<p>The game needs no email address and no real name. There are no ads, no visitor statistics, no cookies and nothing from other companies' sites.</p>
<h2>What is stored, and why</h2>
<h3>Playing without an account</h3>
<p>A random id of the browser, the names that are typed in, races and tournaments with all moves, and best runs. Without that nobody could go on with a race. The legal basis is Art. 6(1)(b) GDPR.</p>
<h3>Playing with an account</h3>
<p>Also the name of the account, the PIN as a hash, devices that are logged in and wrong PINs, settings, friends, invites, ratings, the garage, drawn tracks and chat messages. The legal basis is Art. 6(1)(b) GDPR.</p>
<h3>Reports</h3>
<p>Whoever reports a message or a name is stored with the report and a copy of what was reported, so that the admins can act on it. The legal basis is Art. 6(1)(f) GDPR, the legitimate interest in a safe game.</p>
<h3>IP address</h3>
<p>It is needed to deliver the page. The server also keeps it in memory to limit misuse, such as trying out PINs. It does not go into the database, and visits are not logged. Only error messages of the web server can contain it, which are overwritten all the time. The legal basis is Art. 6(1)(f) GDPR, the legitimate interest in running the server safely.</p>
<h3>In the browser</h3>
<p>The browser stores the id, the login, names used last, settings, unfinished drawings and what has been read in the chat. The game cannot work without that (§ 25(2) no. 2 TDDDG). Deleting the data of this website in the browser deletes it.</p>
<h2>Who can see it</h2>
<p>Other visitors see names, races and chat messages. Whoever opens a race decides who has it in their list. Friends see who is online, and each other's drawn tracks. ${o.hoster === null ? 'Nothing is passed on to others.' : `The server is a machine of ${safe(o.hoster)}, which processes the data on behalf of the operator. Nothing is passed on to others.`}</p>
<h2>How long it stays</h2>
<p>An account stays until it is deleted in the account window. Its name, PIN, friends, ratings, best runs, garage, chat messages and reports go with it. Races with others and drawn tracks stay without the name. Races in which nobody had an account are deleted 30 days after the last move, best runs without an account after a year, and reports that nobody has dealt with after 90 days. Tournaments stay. Backups still hold what was deleted until newer ones replace them.</p>
<h2>Your rights</h2>
<p>You have the right to access, correct, delete and take along your data, to restrict its use, and to object to what is based on Art. 6(1)(f) GDPR. An email to the address above is enough. You can also complain to a data protection authority. Nobody has to give any data, but playing needs a name. There are no automated decisions with legal effect.</p>
</div>`);

/** The pages that a server open to the public needs, by path. There are none without an operator. */
export const legalPages = (operator: Operator | null): ReadonlyMap<string, string> =>
  new Map(operator ? [['/imprint', imprint(operator)], ['/privacy', privacy(operator)]] : []);

/** Leads to them from the bottom of the game. */
export const LEGAL_LINKS = '<footer class="legal"><a href="/imprint">Impressum</a> <a href="/privacy">Datenschutz</a></footer>';
