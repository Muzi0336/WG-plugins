from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter
from functools import lru_cache

S = 2
paper, ink, blue, muted, line = '#edf3fa', '#102744', '#1755cc', '#506580', '#d9e3ef'
white = '#ffffff'
im = Image.new('RGB', (1440*S, 1920*S), paper)
d = ImageDraw.Draw(im)

@lru_cache(None)
def font(size, bold):
    return ImageFont.truetype('C:/Windows/Fonts/msyh'+('bd' if bold else '')+'.ttc', size*S)

def t(x,y,text,size=22,color=ink,bold=False,anchor='lm'):
    d.text((x*S,y*S),text,font=font(size,bold),fill=color,anchor=anchor)

def box(x,y,w,h,c,r=0,edge=None):
    d.rounded_rectangle((x*S,y*S,(x+w)*S,(y+h)*S),r*S,c,edge,width=S)

def stroke(points,c=line,w=2):
    d.line([(x*S,y*S) for x,y in points],c,w*S,joint='curve')

def dot(x,y,r,c):
    d.ellipse(((x-r)*S,(y-r)*S,(x+r)*S,(y+r)*S),c)

def whale(x,y,k,c,bg):
    def oval(a,b,w,h,col):
        d.ellipse(tuple(round(v*S) for v in (x+a*k,y+b*k,x+(a+w)*k,y+(b+h)*k)),col)
    oval(0,15,82,48,c)
    oval(54,6,49,48,c)
    oval(50,-9,46,46,bg)
    oval(80,0,19,15,c)
    oval(97,-4,19,16,c)
    oval(14,35,5,5,bg)
    oval(32,4,5,6,c)
    oval(23,-4,5,5,c)

whale(1120,107,1.96,blue,paper)
t(76,73,'鲸鲸   /   插件市场界面重构',26,blue,True)
t(76,179,'改个群名单，何必先进详情？',72,ink,True)
t(79,280,'把常用设置放回插件列表。选中左边的插件，在右边改完，下一项还在原处。',29,muted)
shadow = Image.new('L', im.size)
ImageDraw.Draw(shadow).rounded_rectangle((72*S,376*S,1368*S,1100*S),28*S,55)
im.paste('#305a89',mask=shadow.filter(ImageFilter.GaussianBlur(26*S)))
box(72,350,1296,733,white,26)
whale(108,381,.53,blue,white)
t(187,400,'插件市场',28,ink,True)
t(407,401,'发现',22,muted)
t(505,401,'已安装',22,blue,True)
box(506,444,66,4,blue,2)
t(1050,400,'从本地安装',20,blue,True)
t(1220,400,'更多',20,ink)
stroke([(1282,397),(1289,404),(1296,397)],ink,2)
box(72,449,1296,1,line)
box(718,450,1,632,line)
box(106,482,576,55,'#f1f5fa',12)
dot(136,507,10,muted);dot(136,507,8,'#f1f5fa');stroke([(143,514),(150,521)],muted,2)
t(168,509,'搜索已安装的插件、人设和主题',20,muted)
for x,label in [(113,'全部  5'),(248,'已启用  3'),(402,'已停用  2'),(563,'筛选')]:
    t(x,578,label,20,blue if x==113 else muted,x==113)
stroke([(617,575),(623,581),(629,575)],muted)
for i,(name,symbol,fg,bg) in enumerate([('群聊安静模式','月',blue,'#d2e3ff'),('日报便签','日','#a25519','#feecd3'),('随手记','记','#137765','#dcf4ec'),('文本工具箱','T','#754eb6','#efe6fd'),('语音语气','声','#b44555','#ffe6eb')]):
    y=655+i*88
    if not i: box(94,y-42,600,84,'#e9f1ff',13)
    else: box(117,y+43,552,1,line)
    box(115,y-25,50,50,bg,14)
    if not i:
        dot(140,y,15,blue);dot(147,y-6,13,bg)
    else: t(140,y,symbol,25,fg,True,'mm')
    t(185,y,name,23,blue if not i else ink,True)
    on=i in (0,1,3)
    t(451,y,'已启用' if on else '已停用',18,muted)
    box(520,y-13,46,26,blue if on else '#8697ac',13);dot(553 if on else 533,y,10,white)
    t(603,y,'设置',20,blue,True)

t(758,513,'群聊安静模式',32,ink,True)
t(758,566,'v1.2.0    /    3 级受限 Wasm    /    WilliamsSum',18,muted)
for x in (1290,1301,1312): dot(x,513,3,ink)
for x,s in [(758,'设置'),(860,'权限'),(957,'说明')]: t(x,636,s,22,blue if x==758 else muted,x==758)
box(758,666,563,1,line);box(758,663,45,4,blue,2)
t(758,719,'启用安静模式的群 ID',22,ink,True)
box(758,752,564,67,white,10,blue)
t(778,785,'10001@chatroom, 10002@chatroom',22)
box(1170,773,2,25,blue)
t(758,856,'多个群用逗号分隔。留空时沿用宿主规则。',20,muted)
t(758,896,'指定群只回复明确 @ 机器人或引用机器人的消息。',20,muted)
box(758,951,564,1,line)
dot(767,1008,5,'#bf690c');t(785,1008,'有未保存的修改',19,muted)
t(1068,1008,'取消',21,muted)
box(1159,978,163,60,blue,11);t(1240,1008,'保存设置',22,white,True,'mm')

t(76,1181,'同一个任务，少走一层',42,ink,True)
t(1360,1185,'从「已安装」中已找到目标插件开始',20,muted,False,'rm')
for i,(label,steps) in enumerate([('原流程',['打开详情','点设置','修改群名单','保存设置']),('新流程',['点行内设置','修改群名单','保存设置'])]):
    y=1282+i*91
    c=blue if i else muted
    t(78,y,label,25,c,True)
    for j,s in enumerate(steps):
        x=236+j*262
        box(x,y-33,201,66,blue if i else white,12)
        t(x+100,y,s,23,white if i else ink,True,'mm')
        if j:
            stroke([(x-47,y),(x-17,y)],c,3);stroke([(x-26,y-8),(x-17,y),(x-26,y+8)],c,3)
    t(1358,y,'4 步' if not i else '3 步',28,c,True,'rm')
box(0,1470,1440,450,ink)
t(76,1546,'功能怎么分，取决于它影响谁',39,white,True)
for i,(head,lines) in enumerate([('整个市场',['发现和已安装留在顶部。刷新、','文档和全局开关归入「更多」，','关闭前说明会影响全部插件、','人设与主题。']),('单个插件',['列表直接显示运行状态和设置。','点名称查看说明，点设置直接','编辑。切换插件时若尚未保存，','可先保存、放弃或留在原处。']),('权限与卸载',['权限单独列出，保存群名单不会','改变授权。卸载放进插件的更多','菜单，确认时列出会移除的设置','和会保留的数据。'])]):
    x=78+i*444
    t(x,1642,'0'+str(i+1),23,'#8dbdff',True);t(x+53,1642,head,27,white,True)
    for j,s in enumerate(lines): t(x,1701+j*36,s,21,'#dbe7f7')
t(78,1871,'鲸鲸桌面端  /  概念设计                                      界面数据为示例，步骤按任务动作计，未做用户计时测试。',18,'#a9bfdc')
im.save(Path(__file__).with_name('whale-market.png'))
