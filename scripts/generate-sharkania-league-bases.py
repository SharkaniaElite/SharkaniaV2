from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4
from reportlab.lib.colors import HexColor, white
from reportlab.lib.utils import ImageReader
from reportlab.platypus import Paragraph
from reportlab.lib.styles import ParagraphStyle
from PIL import Image
from pathlib import Path
import re
base=Path(__file__).resolve().parents[1]
out=base/"public/docs/sharkania-league/SHARKANIA_LEAGUE_2027_Bases.pdf"
out.parent.mkdir(parents=True, exist_ok=True)
W,H=A4
M=43; CW=W-M*2
NAVY=HexColor("#0B1828"); CYAN=HexColor("#007B8E"); LIGHT=HexColor("#EDF7F9"); TEXT=HexColor("#13253B"); MUTED=HexColor("#486074"); LINE=HexColor("#D5E1E7")
c=canvas.Canvas(str(out), pagesize=A4, pageCompression=1)
c.setTitle("Sharkania League 2027 | Bases deportivas")
c.setAuthor("Sharkania League")
c.setSubject("Reglamento deportivo de la temporada 2027")
body=ParagraphStyle("body",fontName="Helvetica",fontSize=10,leading=14.2,textColor=TEXT)
small=ParagraphStyle("small",parent=body,fontSize=8.5,leading=11.5,textColor=MUTED)
strong=ParagraphStyle("strong",parent=small,fontName="Helvetica-Bold",textColor=TEXT)
y=0
pages=[]
def p(txt,style=body,space=6,x=M,width=CW):
    global y
    a=Paragraph(txt,style); w,h=a.wrap(width,1000); a.drawOn(c,x,y-h); y-=h+space
    if y<62: raise ValueError(f"Overflow page {len(pages)} y={y}: {txt[:50]}")
def section(title):
    global y
    y-=7; c.setFillColor(CYAN); c.setFont("Helvetica-Bold",12.3); c.drawString(M,y-12,title); y-=20
def start(n,title,subtitle):
    global y
    pages.append(title)
    c.setFillColor(NAVY); c.rect(0,H-107,W,107,fill=1,stroke=0)
    c.setFillColor(HexColor("#53E1EC")); c.setFont("Helvetica-Bold",10); c.drawString(M,H-26,"SHARKANIA LEAGUE  /  2027")
    c.setFillColor(white); c.setFont("Helvetica-Bold",23); c.drawString(M,H-56,title)
    c.setFont("Helvetica",10); c.drawString(M,H-77,subtitle)
    logo=Image.open(base/"public/images/sharkania-league/escudo.webp").convert("RGBA")
    logo.thumbnail((200,200))
    c.drawImage(ImageReader(logo),W-106,H-92,76,76,mask="auto",preserveAspectRatio=True,anchor="c")
    c.setStrokeColor(LINE);c.line(M,48,W-M,48)
    c.setFillColor(MUTED);c.setFont("Helvetica",8);c.drawString(M,34,"Temporada 2027  •  sharkania.com")
    c.drawRightString(W-M,34,f"{n} / 5")
    y=H-128
def end(): c.showPage()
def table(cols,rows,widths,rowh=17):
    global y
    def line(row,head=False,alt=False):
        global y
        if head or alt:
            c.setFillColor(NAVY if head else LIGHT)
            c.rect(M,y-rowh,CW,rowh,fill=1,stroke=0)
        c.setFont("Helvetica-Bold" if head else "Helvetica",9)
        c.setFillColor(white if head else TEXT)
        x=M
        for i,(val,w) in enumerate(zip(row,widths)):
            if i==0: c.drawString(x+7,y-rowh+5,str(val))
            else: c.drawRightString(x+w-7,y-rowh+5,str(val))
            x+=w
        y-=rowh
    line(cols,True)
    for i,r in enumerate(rows): line(r,alt=i%2==0)
    y-=9
    if y<62: raise ValueError(f"table overflow y={y}")
def callout(txt):
    global y
    a=Paragraph(txt,strong); _,h=a.wrap(CW-22,1000)
    c.setFillColor(LIGHT); c.roundRect(M,y-h-18,CW,h+18,6,fill=1,stroke=0)
    a.drawOn(c,M+11,y-h-9); y-=h+26
fmt=lambda x:f"{x:,}".replace(",",".")
start(1,"Bases deportivas 2027","Calendario, participación y formato competitivo")
section("1. Organización y alcance")
p("Sharkania League es una competición independiente organizada por Sharkania. Se disputa en el club Sharkania League, ID 802592, en ClubGG. La web sharkania.com publicará calendario, posiciones e historial deportivo. El lema de la liga es: <b>Una mala fecha no define tu temporada.</b>")
section("2. Calendario de temporadas")
p("Doce temporadas mensuales durante 2027; dos fechas regulares por semana, domingos y lunes a las 21:00 (hora de Chile, zona America/Santiago). La primera fecha está programada para el domingo 3 de enero a las 21:00. La hora local se ajusta a los cambios estacionales.")
table(["Mes","Fechas","Mes","Fechas"],[("Enero",9,"Julio",8),("Febrero",8,"Agosto",10),("Marzo",9,"Septiembre",8),("Abril",8,"Octubre",9),("Mayo",10,"Noviembre",9),("Junio",8,"Diciembre",8)],[CW*.32,CW*.18,CW*.32,CW*.18],18)
p("Total regular previsto: <b>104 fechas</b>. El calendario puede variar por reprogramaciones. Cada fecha mantiene su temporada y numeración de origen.")
section("3. Cómo participar")
p("<b>1. Descarga ClubGG.</b> Si no tienes la app, descárgala desde <link href='https://clubgg.app.link/p8xEUcC2U8b' color='#007B8E'>este enlace</link> y crea tu cuenta. <b>2. Únete al club:</b> busca el ID <b>802592</b> y solicita ingreso. <b>3. Carga tus fichas:</b> contacta a Clérigo por WhatsApp al <b>+56 9 7791 0256</b>.")
p("Participación para mayores de 18 años. Una cuenta por persona. El ingreso al ranking ocurre automáticamente al disputar la primera fecha. No se requiere cuenta en Sharkania.com; vincular un perfil es opcional.")
p("Los cambios de nickname conservan los puntos e historial previa verificación de la cuenta. La clasificación pública muestra el nickname, no datos personales.")
section("4. Contacto")
p("Clérigo, administración de Sharkania League: <b>+56 9 7791 0256</b>. Consultas sobre ingreso, fichas, calendario, reglas e incidencias. Sitio: <link href='https://sharkania.com/sharkania-league' color='#007B8E'>sharkania.com/sharkania-league</link>.")
end()
start(2,"Formato de los torneos","NL Hold'em Freezeout")
section("5. Configuración")
p("Una sola inscripción por jugador y fecha. No se admiten reentradas, rebuy ni add-on. Stack inicial: <b>7.000 fichas (140 BB)</b>; niveles de 9 minutos; registro tardío de 30 minutos; descanso de 5 minutos cada 55 minutos. Duración estimada: 3 a 3,5 horas.")
p("<b>Buy-in: USD 25 por fecha.</b> USD 20 al pozo del torneo, USD 4 al pozo mensual y USD 1 de comisión (4% del total). Sin premio garantizado, bounty KO, acuerdo de mesa final ni bonificación madrugador. Mínimo de 5 y máximo de 1.000 participantes. Pagos del torneo: aproximadamente 20%, según ClubGG. Tiempo de acción: 15 segundos; banco inicial de 20 segundos y 20 segundos adicionales cada 30 manos.")
section("6. Estructura de ciegas")
p("Primeros 24 niveles de la configuración. SB = ciega pequeña; BB = ciega grande; antes según el cliente. Todos los niveles duran 9 minutos.")
raw=(base/"src/lib/sharkania-league/blind-structure.ts").read_text()
levels=[tuple(map(int,m)) for m in re.findall(r"\[(\d+),(\d+),(\d+),(\d+)\]",raw)]
assert len(levels)==24
table(["Nivel","SB / BB","Ante","Duración"],[(l,fmt(sb)+" / "+fmt(bb),fmt(a),"9 min") for l,sb,bb,a in levels],[CW*.18,CW*.37,CW*.23,CW*.22],16)
p("El nivel 24 no establece un límite: un torneo puede finalizar antes o continuar en niveles posteriores.",small)
end()
start(3,"Clasificación Best 5","Puntuación por posición y desempates")
section("7. Sistema de puntos")
p("Todos los jugadores reciben puntos según su posición final. Cada mes se suman exclusivamente los cinco mejores resultados de cada jugador; si juega menos de cinco fechas, se suman los disponibles. Máximo: 100 puntos por fecha y 500 por temporada. No hay puntos por volumen, asistencia ni referidos.")
pts=[("1",100),("2",85),("3",75),("4",65),("5",60),("6",55),("7",50),("8",45),("9",40),("10",35),("11",33),("12",31),("13",29),("14",27),("15",25),("16",23),("17",21),("18",19),("19",17),("20",15),("21-25",12),("26-30",10),("31-40",8),("41-50",6),("51-60",4),("61-75",3),("76-100",2),("101+",1)]
table(["Posición","Puntos","Posición","Puntos"],[(*pts[i],*pts[i+14]) for i in range(14)],[CW*.32,CW*.18,CW*.32,CW*.18],19)
p("<b>Ejemplo:</b> resultados de 85, 75, 65, 40, 35, 12 y 6 puntos. Computan los primeros cinco (300 puntos); los dos restantes se descartan. Las fechas extra no otorgan una bonificación por asistencia.")
section("8. Desempates")
p("Se comparan sucesivamente las posiciones individuales del mejor al quinto mejor resultado. No se favorece a quienes disputaron más fechas. Si persiste un empate absoluto en una posición no premiada, los jugadores comparten posición.")
p("Si el empate absoluto afecta posiciones premiadas, se disputa un heads-up para dos jugadores o un Freezeout exclusivo para tres o más. Es gratuito, con stacks iniciales iguales, en fecha y horario definidos por la organización. No concede puntos adicionales: solo resuelve las posiciones empatadas. Quien no se presenta queda por debajo de quienes sí se presentan.")
p("Si varios jugadores empatados se ausentan o no se presenta ninguno, la organización comunicará el criterio de resolución antes de entregar los premios.",small)
end()
start(4,"Operación e integridad","Reprogramaciones, incidencias y reclamaciones")
section("9. Participación mínima y reprogramaciones")
p("El mínimo configurado por torneo es de cinco participantes. Si no se alcanza ese mínimo, el torneo no se cancela definitivamente: la organización fijará una nueva fecha y horario y lo comunicará oportunamente. No debe disputarse simultáneamente con la siguiente fecha regular.")
p("La fecha reprogramada conserva su numeración, puntuación y temporada originales, aunque se dispute en el mes siguiente. Ejemplo: una fecha de enero disputada el 3 de febrero puntúa en enero. Best 5 no cambia.")
section("10. Incidencias técnicas")
p("Una desconexión individual o un fallo del dispositivo o conexión del jugador no interrumpe el torneo ni genera puntos compensatorios. Los resultados de torneos correctamente finalizados se respetan.")
p("Si un fallo general invalida el torneo, se reprograma y no se asignan puntos por la partida invalidada. Para la restitución de inscripciones, la organización comprobará el registro y la resolución aplicada por el software, siguiendo el criterio técnico de ClubGG para sus torneos. Si requiere intervención, la organización revisará la incidencia.")
section("11. Integridad competitiva")
p("Se prohíben la colusión, acuerdos para perjudicar a terceros, cuentas múltiples, chip dumping, bots, asistencia en tiempo real (RTA), uso de cuentas ajenas, revelación de información de manos en curso, abuso y acoso.")
p("Infracción leve: advertencia. Conducta reiterada: suspensión temporal. Fraude confirmado: descalificación y pérdida de puntos. Fraude grave o reincidencia: expulsión definitiva. Las sanciones se fundamentan en evidencias y permiten descargos. No se sanciona únicamente por sospechas, denuncias o estadísticas inusuales.")
section("12. Resultados y reclamaciones")
p("Resultados en Sharkania.com dentro de las 24 horas siguientes a cada fecha y actualización del ranking tras cada torneo. Se muestran los resultados individuales, las cinco fechas computadas y las descartadas. Plazo de reclamación de puntuación: 48 horas desde la publicación. Los errores comprobados se corrigen y recalculan. Las denuncias de fraude pueden investigarse incluso fuera del plazo.")
p("La clasificación definitiva se determina 48 horas después de publicar la última fecha de la temporada, incluidas reprogramadas, y una vez resueltos los empates y reclamaciones pendientes.")
end()
start(5,"Premios mensuales","Fondo de la temporada y distribución por posición")
section("13. Fondo mensual y puestos premiados")
p("El fondo mensual se forma con <b>USD 4 por inscripción efectiva</b> a las fechas de la temporada. Se premia al 20% de los participantes únicos del ranking, redondeado hacia arriba, sin exigir un mínimo adicional de fechas. Los premios se determinan al completar todas las fechas y resolver los empates y reclamaciones.")
section("14. Distribución proporcional")
p("Se aplica una curva de pagos decreciente: el peso de la posición i es el mayor entre r elevado a (i-1) y el mínimo relativo m. Para k posiciones premiadas, r = 0,75 hasta 6; 0,76 de 7 a 12; 0,77 a partir de 13. m es el menor valor entre 0,085 y 1,7/k. Cada premio equivale al fondo multiplicado por su peso y dividido por la suma de todos los pesos. El redondeo a centavos reparte los residuos mayores primero, con prioridad al puesto superior en caso de empate. Los premios mínimos pueden quedar agrupados.")
section("15. Ejemplos de enero")
p("Supuestos: los mismos 30, 50 o 100 jugadores disputan las nueve fechas de enero; los importes finales dependen de las inscripciones y participantes únicos.",small)
def scenario(n):
    k=(n+4)//5
    pool=n*9*4*100
    r=.75 if k<=6 else .76 if k<=12 else .77
    minimum=min(.085,1.7/k)
    weights=[max(r**i,minimum) for i in range(k)]
    total=sum(weights)
    exact=[pool*(w/total) for w in weights]
    cents=[int(v) for v in exact]
    residual=pool-sum(cents)
    order=sorted(range(k),key=lambda i:(-(exact[i]-cents[i]),i))
    for i in order[:residual]: cents[i]+=1
    assert sum(cents)==pool
    return pool,cents
scenarios=[scenario(n) for n in (30,50,100)]
usd=lambda cents:("USD "+f"{cents/100:,.2f}".replace(",","X").replace(".",",").replace("X","."))
rows=[(i+1,*[usd(cents[i]) if i<len(cents) else "-" for _,cents in scenarios]) for i in range(20)]
rows.append(("Total",*[usd(pool) for pool,_ in scenarios]))
table(["Puesto","30 jugadores","50 jugadores","100 jugadores"],rows,[CW*.19,CW*.27,CW*.27,CW*.27],15)
end()
c.save()
print(out, out.stat().st_size)
