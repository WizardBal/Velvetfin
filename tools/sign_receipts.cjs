/* Local release attestation. Public verification trusts an explicitly supplied
   key, never a key embedded in the evidence being verified. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
function args(argv){const out={command:argv[0]};for(let i=1;i<argv.length;i+=2){if(!argv[i].startsWith('--')||argv[i+1]===undefined)throw Error('Expected --option value');out[argv[i].slice(2)]=argv[i+1];}return out;}
function required(options,key){if(!options[key])throw Error('Missing --'+key);return options[key];}
function publicFingerprint(key){return sha(crypto.createPublicKey(key).export({type:'spki',format:'der'}));}
function main(argv){
 const options=args(argv);
 if(options.command==='init'){
  const directory=path.resolve(required(options,'key-dir'));fs.mkdirSync(directory,{recursive:true});
  const secret=path.join(directory,'private-key.pem'),publicFile=path.join(directory,'public-key.pem');
  if(fs.existsSync(secret)||fs.existsSync(publicFile))throw Error('Signing keys already exist; refusing to replace them');
  const pair=crypto.generateKeyPairSync('ed25519');
  fs.writeFileSync(secret,pair.privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600,flag:'wx'});
  fs.writeFileSync(publicFile,pair.publicKey.export({type:'spki',format:'pem'}),{flag:'wx'});
  console.log('Release public-key fingerprint: '+publicFingerprint(pair.publicKey.export({type:'spki',format:'pem'})));return;
 }
 const receipt=path.resolve(required(options,'receipt')),bytes=fs.readFileSync(receipt);
 // Signing malformed or failed public evidence is a caller error.
 const document=JSON.parse(bytes.toString('utf8'));
 if(options.command==='sign'){
  if(document.passed!==true)throw Error('Refusing to sign a failed receipt');
  const key=crypto.createPrivateKey(fs.readFileSync(required(options,'private-key')));
  if(key.asymmetricKeyType!=='ed25519')throw Error('Release key must be Ed25519');
  const signature={algorithm:'Ed25519',publicKeySha256:publicFingerprint(crypto.createPublicKey(key).export({type:'spki',format:'pem'})),receiptSha256:sha(bytes),signature:crypto.sign(null,bytes,key).toString('base64')};
  fs.writeFileSync(options.signature||receipt+'.sig',JSON.stringify(signature,null,2)+'\n');
  console.log('Signed exact receipt bytes: '+path.basename(receipt));return;
 }
 if(options.command==='verify'){
  const key=crypto.createPublicKey(fs.readFileSync(required(options,'public-key')));
  if(key.asymmetricKeyType!=='ed25519')throw Error('Release public key must be Ed25519');
  const signature=JSON.parse(fs.readFileSync(options.signature||receipt+'.sig','utf8'));
  if(signature.algorithm!=='Ed25519'||signature.publicKeySha256!==publicFingerprint(key.export({type:'spki',format:'pem'}))||signature.receiptSha256!==sha(bytes))throw Error('Receipt or configured public key does not match its signature');
  if(typeof signature.signature!=='string'||!/^[A-Za-z0-9+/]+={0,2}$/.test(signature.signature)||!crypto.verify(null,bytes,key,Buffer.from(signature.signature,'base64')))throw Error('Invalid release receipt signature');
  if(document.passed!==true)throw Error('Signed receipt is not a pass');
  console.log('Verified exact receipt bytes with configured key: '+path.basename(receipt));return;
 }
 throw Error('Usage: node tools/sign_receipts.cjs init --key-dir DIR; sign --receipt FILE --private-key FILE; verify --receipt FILE --public-key FILE [--signature FILE]');
}
if(require.main===module){try{main(process.argv.slice(2));}catch(error){console.error(error.message);process.exitCode=1;}}
module.exports={main};
