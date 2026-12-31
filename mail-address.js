// Conservative syntax checks only; no DNS probes or silent corrections.
// A syntactically valid address can still be nonexistent or reject mail.
export function validBookingEmail(value){
  if(typeof value!=="string")return false;
  const s=value.trim();
  if(!s||s.length>128||/[\s\x00-\x1f\x7f]/.test(s))return false;
  const parts=s.split("@");
  if(parts.length!==2)return false;
  const [local,domain]=parts;
  if(!local||local.length>64||local.startsWith(".")||local.endsWith(".")||local.includes(".."))return false;
  if(!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local))return false;
  const labels=domain.split(".");
  if(labels.length<2||labels.some(x=>!x||x.length>63||!/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(x)))return false;
  return /^[A-Za-z]{2,63}$/.test(labels.at(-1))||/^xn--[A-Za-z0-9-]{2,59}$/i.test(labels.at(-1));
}
