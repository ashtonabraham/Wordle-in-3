/* Does recalibrating from recent history actually help?
 *
 * Walks real puzzles in date order. For each one the solver sees only the
 * answers from earlier dates -- both to rule words out and to retune weights.
 * Compares frozen all-time constants against several rolling windows.
 */
const fs=require("fs"), path=require("path"), root=path.join(__dirname,"..");
const pat=(g,a)=>{const m=[0,0,0,0,0],u={};for(let i=0;i<5;i++){if(g[i]===a[i])m[i]=2;else u[a[i]]=(u[a[i]]||0)+1;}
 for(let i=0;i<5;i++)if(!m[i]&&u[g[i]]>0){m[i]=1;u[g[i]]--;}return m.map(x=>"xyg"[x]).join("");};
globalThis.window=globalThis;
require(path.join(root,"extension/words.js"));
require(path.join(root,"extension/solver.js"));
const S=globalThis.WordleSolver;

const hist=fs.readFileSync(path.join(root,"data/used.txt"),"utf8").trim().split("\n").map(l=>l.split(" "));
const N=parseInt(process.argv[2]||"300",10), start=hist.length-N;

function trial(mode){
  const dist={}; let sum=0,n=0,fail=0,worst=0;
  for(let i=start;i<hist.length;i++){
    const [date,ans]=hist[i];
    const past=hist.slice(0,i).map(h=>h[1]);
    if(mode==="frozen") S.setUsed(past);          // all-time constants
    else S.learn(past, mode);                     // recalibrate from a window
    globalThis.WORDLE_SEED=parseInt(date.replace(/-/g,""),10);
    const rows=[]; let done=null;
    for(let t=0;t<6;t++){
      const r=S.nextGuess(rows); if(r.error) break;
      const p=pat(r.word,ans); rows.push({word:r.word,pattern:p});
      if(p==="ggggg"){done=rows.length;break;}
    }
    if(done===null){fail++;continue;}
    dist[done]=(dist[done]||0)+1; sum+=done; n++; worst=Math.max(worst,done);
  }
  return {avg:sum/n,worst,fail,dist};
}

console.log(`adaptive vs frozen, last ${N} real puzzles\n`);
console.log("mode          avg    worst fail  distribution");
for(const m of ["frozen",100,200,400,1907]){
  const r=trial(m);
  const label = m==="frozen" ? "frozen" : `window ${m}`;
  console.log(label.padEnd(13), r.avg.toFixed(3), String(r.worst).padStart(5), String(r.fail).padStart(4),
    " ", JSON.stringify(Object.fromEntries(Object.entries(r.dist).sort())));
}
