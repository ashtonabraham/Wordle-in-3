/* Walks real puzzles in date order. For each one the solver is told only the
   answers from strictly earlier dates -- exactly what it would have known. */
const fs=require("fs"), root="/Users/ashton/Documents/projects/new_rust/";
const pat=(g,a)=>{const m=[0,0,0,0,0],u={};for(let i=0;i<5;i++){if(g[i]===a[i])m[i]=2;else u[a[i]]=(u[a[i]]||0)+1;}
 for(let i=0;i<5;i++)if(!m[i]&&u[g[i]]>0){m[i]=1;u[g[i]]--;}return m.map(x=>"xyg"[x]).join("");};
globalThis.window=globalThis;
require(root+"extension/words.js"); require(root+"extension/solver.js");
const S=globalThis.WordleSolver;

const hist=fs.readFileSync(root+"data/used.txt","utf8").trim().split("\n").map(l=>l.split(" "));
const N=parseInt(process.argv[2]||"150",10);
const start=hist.length-N;

const play=(a)=>{const rows=[];for(let t=0;t<6;t++){const r=S.nextGuess(rows);
 if(r.error)return{n:null,rows,err:r.error};
 const p=pat(r.word,a);rows.push({word:r.word,pattern:p});
 if(p==="ggggg")return{n:rows.length,rows};}return{n:null,rows,err:"out of turns"};};

const dist={}; let sum=0,n=0; const fails=[];
for(let i=start;i<hist.length;i++){
  const [date,ans]=hist[i];
  S.learn(hist.slice(0,i).map(h=>h[1]));        // only the past, weighted as the extension does (content.js)
  globalThis.WORDLE_SEED = parseInt(date.replace(/-/g,""),10);  // rotate opener by date
  const r=play(ans);
  if(r.n===null){fails.push(`${date} ${ans} (${r.err}) ${r.rows.map(x=>x.word).join(">")}`);continue;}
  dist[r.n]=(dist[r.n]||0)+1; sum+=r.n; n++;
}
const openers=new Set(); 
console.log(`backtest over the last ${N} real puzzles`);
console.log("3 or fewer  :", (((dist[1]||0)+(dist[2]||0)+(dist[3]||0))/N*100).toFixed(1)+"%");
console.log("distribution:", JSON.stringify(Object.fromEntries(Object.entries(dist).sort())));
console.log("average     :", (sum/n).toFixed(3));
console.log("worst       :", Math.max(...Object.keys(dist).map(Number)));
console.log("failed      :", fails.length);
fails.forEach(f=>console.log("   "+f));
