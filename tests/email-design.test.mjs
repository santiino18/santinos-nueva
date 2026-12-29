import assert from 'node:assert/strict';
import {test} from 'node:test';
import {buildConfirmationEmail} from '../email.js';
import {serveEmailPhoto} from '../email-photo.js';
import {serve} from '../routing.js';
test('confirmation includes official logo, real distinct editorial image, complete accessible data and calendar links',()=>{
 const {htmlContent:html,textContent:text}=buildConfirmationEmail({id:'synthetic',code:'SNT-DEMO0000',customer:'Alex <ejemplo>',serviceName:'Mullet Moderno',barberName:'Nicolás',day:'2027-01-05',start:1050,duration:50,viewToken:'a'.repeat(64),clientOrigin:'https://santinos-nueva-clientes.s15472173.workers.dev'});
 assert.match(html,/assets\/logo\.jpg/);assert.match(html,/assets\/email-tools\.jpg/);assert.doesNotMatch(html,/assets\/salon\.jpg/);assert.match(html,/Fotografía editorial de herramientas de barbería/);
 for(const value of ['Mullet Moderno','Nicolás','17:30 hs','50 min','SNT-DEMO0000','Consultar mi turno','Google Calendar','Apple Calendar','Av. Pellegrini 1648']){assert.ok(html.includes(value),value);assert.ok(text.includes(value)||value==='Consultar mi turno',value)}
 assert.match(html,/Alex &lt;ejemplo&gt;/);assert.doesNotMatch(html,/Alex <ejemplo>/);
 assert.doesNotMatch(html,/\$\s*\d|factura|comprobante de pago/i);
});
test('new image is a static JPEG, available only via GET/HEAD; no agenda access',async()=>{
 const response=await serve(new Request('https://santinos-nueva.s15472173.workers.dev/assets/email-tools.jpg'),{},'owner','');
 assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'image/jpeg');const jpg=new Uint8Array(await response.arrayBuffer());assert.equal(jpg[0],255);assert.equal(jpg[1],216);assert.ok(jpg.length<250000);
 assert.equal(serveEmailPhoto('/assets/email-tools.jpg','POST').status,405);
 assert.equal((await serveEmailPhoto('/assets/email-tools.jpg','HEAD').arrayBuffer()).byteLength,0);
});
