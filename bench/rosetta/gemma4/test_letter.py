from last_letter import checked_letter,INSTRUCTION
q=INSTRUCTION+'"z". Copy that exact value without quotes. Output length: 1 character.\n\nGib nur den letzten Buchstaben von „Blitz“ aus.'
src={'content':'Blitz'}
assert checked_letter(q,src,'stop')=={'content':'z'}
for t in (q+q,q.replace('"z"','"w"'),q.replace('letzten','ersten'),q+' und „Brot“',q.replace('Blitz','Zahn')):
 assert checked_letter(t,src,'stop') is src
for r in ('length','tool_calls'):assert checked_letter(q,src,r) is src
for m in ({'content':'other'},{'content':'Blitz','tool_calls':[{}]}):assert checked_letter(q,m,'stop') is m
print("PASS literal echo guard")
