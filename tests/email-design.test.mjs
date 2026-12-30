import assert from 'node:assert/strict';
import {test} from 'node:test';
import {buildConfirmationEmail,confirmationSubject,validConfirmationSubject,CONFIRMATION_SUBJECT} from '../email.js';
import {serveEmailPhoto} from '../email-photo.js';
import {serve} from '../routing.js';
test('lightweight confirmation includes wordmark, complete accessible data and calendar links, no images',()=>{
 const {subject,htmlContent:html,textContent:text}=buildConfirmationEmail({id:'synthetic',code:'SNT-DEAD0000',customer:'Alex <ejemplo>',serviceName:'Mullet Moderno',barberName:'Nicolás',day:'2027-01-05',start:1050,duration:50,viewToken:'a'.repeat(64),clientOrigin:'https://santinos-nueva-clientes.s15472173.workers.dev'});
 assert.match(html,/SANTINO’S/);assert.doesNotMatch(html,/<img\b|url\(|data:image|<script|<iframe|pixel|<style/i);assert.ok(Buffer.byteLength(html)<7000);assert.equal(subject,CONFIRMATION_SUBJECT+' · SNT-DEAD0000');assert(validConfirmationSubject(subject));
 for(const value of ['Mullet Moderno','Nicolás','17:30 hs','50 min','SNT-DEAD0000','Consultar mi turno','Google Calendar','Apple Calendar','Av. Pellegrini 1648']){assert.ok(html.includes(value),value);assert.ok(text.includes(value)||value==='Consultar mi turno',value)}
 assert.match(html,/Alex &lt;ejemplo&gt;/);assert.doesNotMatch(html,/Alex <ejemplo>/);
 assert.doesNotMatch(html,/\$\s*\d|factura|comprobante de pago/i);
 assert(validConfirmationSubject(CONFIRMATION_SUBJECT));assert(!validConfirmationSubject(subject+'\n'));assert(!validConfirmationSubject(subject+'x'));assert(!validConfirmationSubject('Fixture'));
 assert.notEqual(confirmationSubject('SNT-DEAD0000'),confirmationSubject('SNT-DEAD0001'));
});
test('new image is a static JPEG, available only via GET/HEAD; no agenda access',async()=>{
 const response=await serve(new Request('https://santinos-nueva.s15472173.workers.dev/assets/email-tools.jpg'),{},'owner','');
 assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'image/jpeg');const jpg=new Uint8Array(await response.arrayBuffer());assert.equal(jpg[0],255);assert.equal(jpg[1],216);assert.ok(jpg.length<250000);
 assert.equal(serveEmailPhoto('/assets/email-tools.jpg','POST').status,405);
 assert.equal((await serveEmailPhoto('/assets/email-tools.jpg','HEAD').arrayBuffer()).byteLength,0);
});
test('actual links have absolute HTTPS destinations; clear demo links never use a synthetic reservation token', async()=>{
 const origin='https://santinos-nueva-clientes.s15472173.workers.dev',token='ab'.repeat(32);
 const fixture={id:'synthetic',code:'SNT-DEMO0000',customer:'Alex',serviceName:'Mullet Moderno',barberName:'Nicolás',day:'2027-01-05',start:1050,duration:50,viewToken:token,clientOrigin:origin};
 const {htmlContent:html}=buildConfirmationEmail(fixture);
 const urls=[...html.matchAll(/href="([^"]+)"/g)].map(m=>new URL(m[1].replaceAll('&amp;','&')));
 assert(urls.every(u=>u.protocol==='https:'));
 assert(urls.some(u=>u.origin===origin&&u.pathname==='/'&&u.searchParams.get('turno')===token));
 assert(urls.some(u=>u.origin===origin&&u.pathname==='/api/calendar.ics'&&u.searchParams.get('turno')===token));
 const g=urls.find(u=>u.hostname==='calendar.google.com');
 assert.equal(g.searchParams.get('dates'),'20270105T203000Z/20270105T212000Z');
 assert(urls.some(u=>u.hostname==='www.google.com'&&u.searchParams.get('query').includes('Pellegrini 1648')));
 assert(urls.some(u=>u.hostname==='wa.me'));
 const preview=await serve(new Request('https://santinos-nueva.s15472173.workers.dev/assets/email-preview.html'),{},'owner','');
 assert.equal(preview.status,200);const sample=await preview.text();
 assert.match(sample,/SIN RESERVA REAL/);assert.match(sample,/Abrir sitio de turnos/);assert.doesNotMatch(sample,/\?turno=/);
 const demo=await serve(new Request('https://santinos-nueva.s15472173.workers.dev/assets/email-demo.ics'),{},'owner','');
 assert.equal(demo.status,200);const ics=await demo.text();
 assert.match(ics,/STATUS:TENTATIVE/);assert.doesNotMatch(ics,/VALARM/);assert(ics.split('\r\n').every(line=>Buffer.byteLength(line)<=75));
});
