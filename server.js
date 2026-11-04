import express from 'express';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { pool } from './db.js';
import { hashPassword, verifyPassword, tokenHash } from './auth.js';
const app = express();
app.disable('x-powered-by');
app.use(express.json({limit:'8kb'}));
app.use((req,res,next)=>{res.set({'X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','Content-Security-Policy':"default-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'; form-action 'self'"});if(req.path.startsWith('/api/'))res.set('Cache-Control','no-store');next();});
// Same-origin JSON requests only. No cross-origin CORS access is enabled.
app.use('/api',(req,res,next)=>{
 if(req.method==='POST' && ((!req.is('application/json')) || (req.get('sec-fetch-site')==='cross-site')))return res.status(403).json({error:'請從本站頁面提交。'});
 next();
});
const cookieOptions={httpOnly:true,sameSite:'strict',secure:process.env.COOKIE_SECURE==='true',path:'/'};
const cookieName='lms_session';
const getToken=req=>{const match=(req.headers.cookie||'').match(/(?:^|;\s*)lms_session=([a-f0-9]{64})(?:;|$)/);return match?.[1];};
const publicUser=row=>({id:row.uid,name:row.uname,email:row.email,role:Number(row.permission_role),roleName:({1:'Customer',2:'Driver',3:'Admin'})[row.permission_role]});
const attempts=new Map();
const cleanup=setInterval(()=>{for(const [key,value]of attempts)if(value.until<Date.now())attempts.delete(key);},60000);cleanup.unref();
const dummyHash=await hashPassword(randomBytes(32).toString('hex'));
app.post('/api/login',async(req,res)=>{
 const key=req.ip;const now=Date.now();let entry=attempts.get(key);
 if(!entry||entry.until<now){entry={count:0,until:now+15*60*1000};attempts.set(key,entry);}
 if(++entry.count>15)return res.status(429).json({error:'嘗試次數過多，請於 15 分鐘後重試。'});
 const {email,password}=req.body||{};
 if(typeof email!=='string'||typeof password!=='string'||email.length>100||password.length>256||!password)return res.status(400).json({error:'請輸入有效的電郵及密碼。'});
 const result=await pool.query('SELECT u.uid,u.uname,u.email,u.permission_role,p.password_hash FROM lms.users u JOIN lms.passwords p ON p.uid=u.uid WHERE lower(u.email)=$1 AND u.active=true',[email.trim().toLowerCase()]);
 const user=result.rows[0];const valid=await verifyPassword(password,user?.password_hash||dummyHash);
 if(!user||!valid)return res.status(401).json({error:'電郵或密碼不正確。'});
 const token=randomBytes(32).toString('hex');
 const previous=getToken(req);
 if(previous)await pool.query('DELETE FROM lms.sessions WHERE token_hash=$1',[tokenHash(previous)]);
 await pool.query("INSERT INTO lms.sessions(token_hash,uid,expires_at) VALUES ($1,$2,now()+interval '8 hours')",[tokenHash(token),user.uid]);
 res.cookie(cookieName,token,{...cookieOptions,maxAge:8*60*60*1000});res.json({user:publicUser(user)});
});
app.get('/api/me',async(req,res)=>{
 const token=getToken(req);if(!token)return res.status(401).json({error:'請先登入。'});
 const result=await pool.query('SELECT u.uid,u.uname,u.email,u.permission_role FROM lms.sessions s JOIN lms.users u ON u.uid=s.uid WHERE s.token_hash=$1 AND s.expires_at>now() AND u.active=true',[tokenHash(token)]);
 if(!result.rowCount)return res.status(401).json({error:'登入已過期，請重新登入。'});
 res.json({user:publicUser(result.rows[0])});
});
app.post('/api/logout',async(req,res)=>{const token=getToken(req);if(token)await pool.query('DELETE FROM lms.sessions WHERE token_hash=$1',[tokenHash(token)]);res.clearCookie(cookieName,cookieOptions);res.json({ok:true});});
// Explicit allowlist prevents .env, SQL, server code and dependency files being served.
const root=fileURLToPath(new URL('.',import.meta.url));
for(const file of ['main.html','styles.css','app.js'])app.get('/'+file,(req,res)=>res.sendFile(file,{root}));
app.get('/',(req,res)=>res.sendFile('main.html',{root}));
app.use((error,req,res,next)=>{console.error('Request failed:',error.code||error.name);res.status(error.type==='entity.parse.failed'?400:500).json({error:error.type==='entity.parse.failed'?'無效的請求。':'伺服器暫時無法處理，請檢查連線及資料表。'});});
const port=Number(process.env.PORT||3000);
const server=app.listen(port,'127.0.0.1',()=>console.log(`LMS: http://localhost:${port}`));
process.on('SIGINT',()=>server.close(()=>pool.end().finally(()=>process.exit())));
