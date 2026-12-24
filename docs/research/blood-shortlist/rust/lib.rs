#[no_mangle]
pub unsafe extern "C" fn select_rows(op:*const u64, ol:usize, pp:*const u64, pl:usize, qp:*const u64, ql:usize, count:u64, limit:u64, out:*mut u64, outlen:usize, sp:*mut u64, sl:usize)->i32 {
    let offsets=std::slice::from_raw_parts(op,ol); let postings=std::slice::from_raw_parts(pp,pl); let query=std::slice::from_raw_parts(qp,ql); let result=std::slice::from_raw_parts_mut(out,outlen);
    if ql==1 {
        let start=offsets[query[0] as usize] as usize; let end=offsets[query[0] as usize+1] as usize;
        let len=end-start;
        if len==0 {return -1}
        if limit==0 {return 0}
        if len>limit as usize {return -2}
        result[..len].copy_from_slice(&postings[start..end]);
        return len as i32;
    }
    let scratch=std::slice::from_raw_parts_mut(sp,sl); let ids=ql; let scores=ids+count as usize; let buckets=scores+count as usize;
    scratch[buckets..buckets+ql+1].fill(0);
    let mut maxlen=0u64; let mut extra=0u64;
    for (i,&t) in query.iter().enumerate() {
        let start=offsets[t as usize]; let plen=offsets[t as usize+1]-start; scratch[i]=start;
        if plen>maxlen { extra=extra.saturating_add(maxlen).min(limit); maxlen=plen; }
        else {extra=extra.saturating_add(plen).min(limit);}
    }
    if limit>0 && maxlen>limit && extra<limit {return -2}
    let mut len=0;
    if ql==2 || ql==3 {
        let mut c0=scratch[0] as usize; let mut c1=scratch[1] as usize; let mut c2=if ql==3 {scratch[2] as usize} else {0};
        let e0=offsets[query[0] as usize+1] as usize; let e1=offsets[query[1] as usize+1] as usize; let e2=if ql==3 {offsets[query[2] as usize+1] as usize} else {0};
        loop {
            let a=if c0<e0 {postings[c0]} else {count}; let b=if c1<e1 {postings[c1]} else {count}; let c=if c2<e2 {postings[c2]} else {count};
            let next=a.min(b).min(c); if next==count {break} let mut score=0;
            if a==next {c0+=1;score+=1} if b==next {c1+=1;score+=1} if c==next {c2+=1;score+=1}
            scratch[ids+len]=next; scratch[scores+len]=score; scratch[buckets+score as usize]+=1; len+=1;
        }
    } else {
    loop {
        let mut next=count;
        for (i,&t) in query.iter().enumerate() { if scratch[i] < offsets[t as usize+1] { next=next.min(postings[scratch[i] as usize]); } }
        if next==count { break; }
        let mut score=0;
        for (i,&t) in query.iter().enumerate() { if scratch[i] < offsets[t as usize+1] && postings[scratch[i] as usize]==next { scratch[i]+=1; score+=1; } }
        scratch[ids+len]=next; scratch[scores+len]=score; scratch[buckets+score as usize]+=1; len+=1;
    }
    }
    if len==0 {return -1} let mut n=0usize;
    for score in (1..=ql).rev() {
        let bucket=scratch[buckets+score] as usize;
        if n==limit as usize {return n as i32}
        if n+bucket>limit as usize {return -2}
        for j in 0..len {if scratch[scores+j]==score as u64 {result[n]=scratch[ids+j]; n+=1;}}
    }
    n as i32
}
