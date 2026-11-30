const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuid } = require('uuid');
const { PDFDocument } = require('pdf-lib');
const { safeName } = require('../utils/common');
const { getPrinterCapabilities } = require('../printer');
const uploadLimiter = require('express-rate-limit').rateLimit;
const ALLOWED = new Set(['application/pdf','image/jpeg','image/png','image/webp']);
const PAPER = new Set(['A4','A3','Letter','Legal']);
async function detectType(file) {
  const h = Buffer.alloc(16); const fd = await fs.promises.open(file, 'r'); let n;
  try { ({ bytesRead: n } = await fd.read(h, 0, h.length, 0)); } finally { await fd.close(); }
  return detectTypeBuffer(h.subarray(0, n));
}
function detectTypeBuffer(b) {
  if (b.length >= 5 && b.subarray(0,5).toString('ascii') === '%PDF-') return { mime:'application/pdf', ext:'pdf' };
  if (b.length >= 8 && b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return { mime:'image/png', ext:'png' };
  if (b.length >= 3 && b[0]===0xff && b[1]===0xd8 && b[2]===0xff) return { mime:'image/jpeg', ext:'jpg' };
  if (b.length >= 12 && b.subarray(0,4).toString('ascii')==='RIFF' && b.subarray(8,12).toString('ascii')==='WEBP') return { mime:'image/webp', ext:'webp' };
  return null;
}
function parseRange(value, pageCount) {
  if (!value) return '';
  if (value.length > 100 || !/^[\d\s,-]+$/.test(value)) throw new Error('Page range must look like 1-3,5.');
  const selected = new Set();
  for (const part of value.split(',')) {
    const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!m) throw new Error('Page range must look like 1-3,5.');
    const a=Number(m[1]), b=Number(m[2]||m[1]);
    if(a<1 || b<a || b>pageCount || b-a>500) throw new Error(`Page range must be between 1 and ${pageCount}.`);
    for(let n=a;n<=b;n++) selected.add(n);
  }
  return [...selected].sort((a,b)=>a-b).join(',');
}
function createUploadRouter({ db, logger, queue, uploadsDir, maxMb, maxFiles }) {
  const router=express.Router();
  const storage=multer.diskStorage({ destination: uploadsDir, filename: (req,file,cb)=>cb(null,`${uuid()}.upload`) });
  const upload=multer({storage,limits:{fileSize:maxMb*1024*1024,files:maxFiles,fields:5,fieldSize:12000},fileFilter:(req,file,cb)=>cb(null,true)});
  const estimateUpload=multer({storage:multer.memoryStorage(),limits:{fileSize:maxMb*1024*1024,files:1,fields:0}});
  router.post('/api/estimate',uploadLimiter({windowMs:15*60*1000,limit:30,standardHeaders:true,legacyHeaders:false}),estimateUpload.single('file'),async(req,res,next)=>{
    try { if(!req.file) return res.status(400).json({error:'Choose one file to estimate.'});const type=detectTypeBuffer(req.file.buffer);if(!type||!ALLOWED.has(type.mime))return res.status(400).json({error:'Choose a PDF, JPG, PNG, or WEBP file.'});let pages=1;if(type.mime==='application/pdf'){const pdf=await PDFDocument.load(req.file.buffer,{ignoreEncryption:false});pages=pdf.getPageCount();if(!pages)throw new Error('PDF has no printable pages.');}res.json({pages}); }
    catch(e){res.status(400).json({error:e.message==='Unexpected end of file'?'The file is damaged or incomplete.':(e.message||'Could not read this file.')});}
  });
  router.post('/api/orders', uploadLimiter({windowMs:15*60*1000,limit:12,standardHeaders:true,legacyHeaders:false,message:{error:'Too many upload attempts. Please wait and try again.'}}), (req,res,next)=>upload.array('files',maxFiles)(req,res,err=>err?next(err):next()), async (req,res,next)=>{
    const files=req.files||[]; const created=[];
    try {
      if(!files.length) throw Object.assign(new Error('Choose at least one file.'),{status:400});
      if(files.length>maxFiles) throw Object.assign(new Error(`You can upload up to ${maxFiles} files per order.`),{status:400});
      let raw;try{raw=JSON.parse(req.body.options||'[]')}catch(_){throw Object.assign(new Error('Print options could not be read. Refresh the page and try again.'),{status:400});}
      if(!Array.isArray(raw)||raw.length!==files.length) throw Object.assign(new Error('File options did not match uploaded files. Please refresh and try again.'),{status:400});
      const settings=Object.fromEntries(db.prepare('SELECT key,value FROM settings').all().map(x=>[x.key,x.value]));
      const printerName=settings.default_printer||'';
      let printerCapabilities;
      const validated=[];
      for(let i=0;i<files.length;i++){
        const f=files[i]; const type=await detectType(f.path);
        if(!type||!ALLOWED.has(type.mime)) throw Object.assign(new Error(`${safeName(f.originalname)} is not a supported PDF, JPG, PNG, or WEBP file.`),{status:400});
        const extension=path.extname(f.originalname).slice(1).toLowerCase();
        const validExtensions={ 'application/pdf':['pdf'], 'image/jpeg':['jpg','jpeg'], 'image/png':['png'], 'image/webp':['webp'] };
        if(!validExtensions[type.mime].includes(extension)) throw Object.assign(new Error(`${safeName(f.originalname)} has a file extension that does not match its actual file type.`),{status:400});
        const o=raw[i]||{}; const copies=Number(o.copies);
        if(!Number.isInteger(copies)||copies<1||copies>20) throw Object.assign(new Error(`Copies for ${safeName(f.originalname)} must be from 1 to 20.`),{status:400});
        if(!['bw','color'].includes(o.color)||!PAPER.has(o.paperSize)||typeof o.duplex!=='boolean') throw Object.assign(new Error(`Print options for ${safeName(f.originalname)} are invalid.`),{status:400});
        // Validate against the current shop printer before accepting an order; queue-time checks cover printer changes after upload.
        if(!printerCapabilities) printerCapabilities=await getPrinterCapabilities(printerName);
        if(printerCapabilities.paperStatus==='known'&&!printerCapabilities.papers.includes(o.paperSize)) throw Object.assign(new Error(`${printerCapabilities.printer||'The selected printer'} does not support ${o.paperSize} paper. Choose one of: ${printerCapabilities.papers.join(', ')||'none reported'}.`),{status:400});
        if(printerCapabilities.status==='known'&&o.duplex&&printerCapabilities.duplex===false) throw Object.assign(new Error(`${printerCapabilities.printer||'The selected printer'} does not support double-sided printing. Choose single-sided printing or ask the shop to change printers.`),{status:400});
        let pages=1;
        if(type.mime==='application/pdf') { try{const pdf=await PDFDocument.load(await fs.promises.readFile(f.path),{ignoreEncryption:false});pages=pdf.getPageCount();if(!pages)throw new Error('No pages');}catch(_){throw Object.assign(new Error(`${safeName(f.originalname)} could not be read. Make sure the PDF is not damaged or password protected.`),{status:400});} }
        let range;try{range=parseRange(String(o.pageRange||'').trim(),pages)}catch(e){throw Object.assign(e,{status:400});}const count=range?range.split(',').length:pages;
        const rate=Number(o.color==='bw'?settings.price_bw:settings.price_color); if(!Number.isFinite(rate)||rate<0) throw new Error('Shop pricing is invalid. Ask the shop owner to check settings.');
        validated.push({file:f,type,o,copies,pages:count,range,price:rate*count*copies});
      }
      const orderId=uuid(), now=new Date().toISOString(), customer=safeName(req.body.customerName||'').trim().slice(0,100), phone=String(req.body.customerPhone||'').replace(/[^+\d ()-]/g,'').slice(0,30);
      const transaction=db.transaction(()=>{
        db.prepare('INSERT INTO orders(id,customer_name,customer_phone,status,created_at) VALUES(?,?,?,?,?)').run(orderId,customer,phone,'queued',now);
        for(const x of validated){const id=uuid(); const ext=x.type.ext; const stored=`${id}.${ext}`; const finalPath=path.join(uploadsDir,stored); fs.renameSync(x.file.path,finalPath); created.push(finalPath);
          db.prepare('INSERT INTO jobs(id,order_id,original_name,stored_name,mime,status,copies,color,duplex,paper_size,page_range,page_count,price,error,attempts,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,0,?,?)').run(id,orderId,safeName(x.file.originalname),stored,x.type.mime,'queued',x.copies,x.o.color,x.o.duplex?1:0,x.o.paperSize,x.range,x.pages,x.price,now,now);
        }
      }); transaction(); logger.info(`Accepted order ${orderId} with ${files.length} file(s)`); queue.wake();
      res.status(201).json({orderId,url:`/status/${orderId}`});
    }catch(e){for(const f of files)try{fs.unlinkSync(f.path)}catch(_){} for(const f of created)try{fs.unlinkSync(f)}catch(_){} next(e.status?e:Object.assign(new Error('The server could not store this upload. Please try again.'),{status:500}));}
  });
  router.use((err,req,res,next)=>{ if(err.code==='LIMIT_FILE_SIZE')return res.status(413).json({error:`Each file must be ${maxMb} MB or smaller.`}); if(err.code==='LIMIT_FILE_COUNT')return res.status(400).json({error:`You can upload up to ${maxFiles} files per order.`}); if(err.code==='LIMIT_UNEXPECTED_FILE')return res.status(400).json({error:`You can upload up to ${maxFiles} files using the file picker.`}); if(err.code==='LIMIT_FIELD_COUNT'||err.code==='LIMIT_PART_COUNT')return res.status(400).json({error:'The upload contains too many form fields.'}); next(err); });
  return router;
}
module.exports={createUploadRouter,parseRange,detectType,detectTypeBuffer};
