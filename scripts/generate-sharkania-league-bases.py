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
c.setSubject("Bases deportivas - versión para revisión, diciembre 2026")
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
    c.setFillColor(MUTED);c.setFont("Helvetica",8);c.drawString(M,34,"Versión para revisión  •  16 de diciembre de 2026  •  sharkania.com")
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
callout("DOCUMENTO PARA REVISIÓN. El reglamento deportivo principal está acordado. No constituye una oferta de juego con dinero real ni acredita autorización comercial. Las fichas de club son virtuales y no tienen valor monetario.")
section("1. Organización y alcance")
p("Sharkania League es una competición independiente organizada por Sharkania. Se disputa en el club Sharkania League, ID 802592, en ClubGG. La web sharkania.com publicará calendario, posiciones e historial deportivo. El lema de la liga es: <b>Una mala fecha no define tu temporada.</b>")
section("2. Calendario de temporadas")
p("Doce temporadas mensuales durante 2027; dos fechas regulares por semana, domingos y lunes a las 21:00 (hora de Chile, zona America/Santiago). La primera fecha está programada para el domingo 3 de enero a las 21:00. La hora local se ajusta a los cambios estacionales.")
table(["Mes","Fechas","Mes","Fechas"],[("Enero",9,"Julio",8),("Febrero",8,"Agosto",10),("Marzo",9,"Septiembre",8),("Abril",8,"Octubre",9),("Mayo",10,"Noviembre",9),("Junio",8,"Diciembre",8)],[CW*.32,CW*.18,CW*.32,CW*.18],18)
p("Total regular previsto: <b>104 fechas</b>. El calendario puede variar por reprogramaciones. Cada fecha mantiene su temporada y numeración de origen.")
section("3. Registro e identificación")
p("Pertenecer al club ID 802592, cumplir los requisitos de edad (18 años o mayoría legal aplicable, si es superior) y elegibilidad de la plataforma y jurisdicción. Una única cuenta por persona. El ingreso al ranking ocurre automáticamente al disputar la primera fecha. No se requiere cuenta en Sharkania.com; vincular un perfil es opcional.")
p("Los cambios de nickname conservan los puntos e historial previa verificación de la cuenta. La clasificación pública muestra el nickname, no datos personales. La vinculación segura de cuentas está pendiente de validación técnica.")
section("4. Contacto")
p("Administración de Sharkania League: <b>+56 9 7791 0256</b>. Consultas sobre ingreso, carga de fichas virtuales, calendario, reglas e incidencias. Sitio: <link href='https://sharkania.com/sharkania-league' color='#007B8E'>sharkania.com/sharkania-league</link>.")
p("ClubGG es un cliente gratuito de póker con fichas de juego sin valor monetario. No patrocina, avala ni organiza esta actividad independiente.",strong)
end()
start(2,"Formato de los torneos","NL Hold'em Freezeout  /  Hyper Turbo")
section("5. Configuración")
p("Una sola inscripción por jugador y fecha. No se admiten reentradas, rebuy ni add-on. Stack inicial: <b>7.000 fichas (140 BB)</b>; niveles de 9 minutos; registro tardío de 30 minutos; descanso de 5 minutos cada 55 minutos. Duración objetivo aproximada: 3 a 3,5 horas, no garantizada ni validada mediante piloto.")
p("Configuración mostrada por la organización: ingreso de 25 unidades virtuales (20 al pozo del torneo + 5 de tarifa configurada); sin premio garantizado, sin bounty KO, sin acuerdo de mesa final ni bonificación madrugador. Mínimo de 5 participantes y máximo configurado de 1.000. Estructura de pagos del torneo: aproximadamente 20%, según el software. Tiempo de acción: 15 segundos; banco inicial de 20 segundos y 20 segundos adicionales cada 30 manos.")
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
p("Pendiente de definir antes de oficializar la versión definitiva: desempate con varios ausentes empatados o sin ningún jugador presente.",small)
end()
start(4,"Operación e integridad","Reprogramaciones, incidencias y reclamaciones")
section("9. Participación mínima y reprogramaciones")
p("El mínimo configurado por torneo es de cinco participantes. Si no se alcanza ese mínimo, el torneo no se cancela definitivamente: la organización fijará una nueva fecha y horario y lo comunicará oportunamente. No debe disputarse simultáneamente con la siguiente fecha regular.")
p("La fecha reprogramada conserva su numeración, puntuación y temporada originales, aunque se dispute en el mes siguiente. Ejemplo: una fecha de enero disputada el 3 de febrero puntúa en enero. Best 5 no cambia.")
section("10. Incidencias técnicas")
p("Una desconexión individual o un fallo del dispositivo o conexión del jugador no interrumpe el torneo ni genera puntos compensatorios. Los resultados de torneos correctamente finalizados se respetan.")
p("Si un fallo general invalida el torneo, se reprograma y no se asignan puntos por la partida invalidada. La restitución de inscripciones virtuales seguirá el mecanismo que efectivamente aplique el software del club, tomando como referencia el criterio de los torneos de la plataforma. Los términos de ClubGG (secciones 19 y 20) contemplan invalidar juegos por errores y realizar esfuerzos razonables para restituir tickets de sus propios torneos ante fallos de servidor. La equivalencia para clubes privados es una hipótesis técnica aún no verificada; no se garantiza una restitución automática.")
section("11. Integridad competitiva")
p("Se prohíben la colusión, acuerdos para perjudicar a terceros, cuentas múltiples, chip dumping, bots, asistencia en tiempo real (RTA), uso de cuentas ajenas, revelación de información de manos en curso, abuso y acoso.")
p("Infracción leve: advertencia. Conducta reiterada: suspensión temporal. Fraude confirmado: descalificación y pérdida de puntos. Fraude grave o reincidencia: expulsión definitiva. Las sanciones se fundamentan en evidencias y permiten descargos. No se sanciona únicamente por sospechas, denuncias o estadísticas inusuales.")
section("12. Resultados y reclamaciones")
p("Resultados en Sharkania.com dentro de las 24 horas siguientes a cada fecha y actualización del ranking tras cada torneo. Se muestran los resultados individuales, las cinco fechas computadas y las descartadas. Plazo de reclamación de puntuación: 48 horas desde la publicación. Los errores comprobados se corrigen y recalculan. Las denuncias de fraude pueden investigarse incluso fuera del plazo.")
p("La clasificación definitiva se determina 48 horas después de publicar la última fecha de la temporada, incluidas reprogramadas, y una vez resueltos los empates y reclamaciones pendientes.")
end()
start(5,"Cierre de temporada","Distribución deportiva prevista y condiciones pendientes")
section("13. Posiciones premiables y distribución")
p("Para el cierre mensual, el diseño aprobado contempla el 20% de participantes únicos del ranking, redondeado hacia arriba, sin exigir un mínimo adicional de fechas. No se entrega ningún reconocimiento hasta disputar todas las fechas de la temporada y resolver empates y reclamaciones.")
p("La distribución siguiente expresa el modelo deportivo previsto del fondo mensual, <b>sujeto a validar que exista una modalidad admisible y efectivamente habilitada</b>. No representa una promesa de dinero, transferencia, premio canjeable ni fondo garantizado.")
table(["Cantidad de posiciones","Campeón","Resto"],[("1","100%","-"),("2","60%","40%"),("3","50%","30% / 20%"),("4 o más","30%","70%")],[CW*.46,CW*.23,CW*.31],21)
p("Para cuatro o más posiciones, el 70% restante se divide en dos partes: 35% repartido por pesos lineales decrecientes del segundo al último puesto premiable, y 35% repartido por igual entre esos mismos puestos. Si hay k premiados, los pesos son k-1, k-2, ..., 1. Si se aplican dos decimales en una unidad admisible, las diferencias de redondeo se asignan al campeón para completar el 100%.")
section("14. Alcance y condiciones de plataforma")
p("Se aplican los requisitos de elegibilidad y las normas de la plataforma. El cliente permite actividades de juego con fichas virtuales sin valor monetario; Sharkania League es una organización independiente. No se ha validado la operación de un fondo mensual con valor monetario ni la aceptación de medios de pago. No se publican instrucciones de pago en estas bases.")
p("Las bases deportivas deben revisarse antes de su publicación definitiva. Pendientes: resolver los casos extremos de desempate, confirmar el mecanismo técnico de restitución en torneos privados y validar la modalidad de reconocimiento mensual y cualquier condición de plataforma y autorización aplicable. No se ha ejecutado un piloto.")
section("15. Referencias y contacto")
p("Condiciones de servicio de ClubGG (secciones 7, 19 y 20): <link href='https://www.clubgg.com/poker-terms-of-service' color='#007B8E'>clubgg.com/poker-terms-of-service</link>.<br/>Guía de promoción: <link href='https://www.clubgg.com/media-guideline' color='#007B8E'>clubgg.com/media-guideline</link>.<br/>Administración de Sharkania League: <b>+56 9 7791 0256</b>.",small)
callout("ClubGG es un cliente gratuito de póker con fichas de juego sin valor monetario. No patrocina, avala ni organiza esta actividad independiente.")
end()
c.save()
print(out, out.stat().st_size)
