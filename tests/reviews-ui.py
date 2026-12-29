"""Local-only mobile UI tests; all web requests are intercepted.
Usage: python tests/reviews-ui.py ../santinos-opiniones-clientes
Requires Playwright Python and chromium. The fixture is never imported by Workers.
"""
from pathlib import Path
from playwright.sync_api import sync_playwright
import datetime, json, os, subprocess, sys
from urllib.parse import urlparse

backend=Path(__file__).resolve().parents[1]
client=Path(sys.argv[1]).resolve()
today=datetime.date.today().isoformat()
future=(datetime.date.today()+datetime.timedelta(days=60)).isoformat()
fixture=json.loads((backend/"tests/reviews-demo.json").read_text())
assert fixture["demoOnly"] and len(fixture["items"])==15
code="a"*64
services=[dict(id="corte",name="Corte Clásico",price=20000,min=40)]
barbers=[dict(id="test-barber",name="Demo",days="2,3,4,5,6",opening=600,closing=1140,sat_opening=570,saturday=1110,service_ids="corte",specialty="Corte",photo=None,active=1,commission=50,version=1,has_password=1)]

def markup(root,module):
    js=f'''import {{register}} from "node:module"; register("./tests/html-loader.mjs",import.meta.url);const {{default:worker}}=await import("./{module}");const resp=await worker.fetch(new Request("https://fixture.example/"),{{OWNER_PASSWORD:"fixture-only-password"}});process.stdout.write(await resp.text());'''
    return subprocess.check_output(["node","--input-type=module","-e",js],cwd=root,text=True)
client_html=markup(client,"worker.js")
owner_html=markup(backend,"worker-acceso.js")

def payload(items):
    count=len(items)
    return dict(ok=True,count=count,average=sum(i["rating"] for i in items)/count if count else None,distribution=[dict(rating=i/2,count=sum(j["rating"]==i/2 for j in items)) for i in range(10,1,-1)],items=items,page=1,hasMore=False)

def client_test(browser,device,width):
    context=browser.new_context(**{**device,"viewport":{"width":width,"height":850},"reduced_motion":"reduce","timezone_id":"America/Argentina/Buenos_Aires"})
    page=context.new_page();errors=[];calls=[];items=[];mode=["ok"]
    page.on("pageerror",lambda e:errors.append(str(e)))
    def mock(route):
        r=route.request;u=urlparse(r.url);path=u.path
        if u.hostname!="fixture.example": return route.abort()
        if path=="/": return route.fulfill(status=200,content_type="text/html",body=client_html)
        if path=="/api/public": return route.fulfill(json=dict(services=services,barbers=barbers,today=today,maxDate=future,payments=dict(enabled=False),email=dict(enabled=False)))
        if path=="/api/reviews":
            if mode[0]=="offline":return route.fulfill(status=503,json={"error":"Fixture outage"})
            return route.fulfill(json=payload(items))
        if path=="/api/reviews/submit":
            calls.append(r.post_data_json)
            items.append({"name":"Demo UI","rating":1.5,"comment":"Ejemplo ficticio de interfaz."})
            return route.fulfill(status=201,json={"ok":True})
        if path=="/api/slots":return route.fulfill(json={"slots":[600,630]})
        if path.startswith("/api/"):calls.append((r.method,path));return route.fulfill(json={})
        return route.fulfill(status=204)
    page.route("**/*",mock)
    page.route_web_socket("**/api/live",lambda w:w.on_message(lambda m:w.send("pong") if m=="ping" else None))
    page.goto("https://fixture.example/#opinar="+code,wait_until="domcontentloaded")
    page.locator("#rv-count").wait_for()
    assert "0 opiniones" in page.locator("#rv-count").inner_text()
    assert page.locator("#rv-details").get_attribute("open") is not None
    assert code not in page.url
    assert page.locator("#rv-code-label").is_hidden()
    page.locator('input[name="rv-rating"][value="1.5"]').check(force=True)
    page.locator("#rv-name").fill("Demo")
    page.locator("#rv-comment").fill("Ejemplo ficticio de interfaz.")
    page.locator("#rv-send").click()
    page.wait_for_function("document.getElementById('rv-form-status').textContent.includes('Gracias')")
    assert calls[0]["token"]==code and calls[0]["rating"]==1.5
    assert not any(isinstance(x,tuple) and x[0]=="POST" for x in calls)
    page.wait_for_function("document.getElementById('rv-count').textContent.includes('1 opinión')")
    bounds=page.locator("#opiniones").evaluate("(e)=>({left:e.getBoundingClientRect().left,right:e.getBoundingClientRect().right,scroll:e.scrollWidth,width:e.clientWidth})")
    assert bounds["left"]>=-1 and bounds["right"]<=width+1 and bounds["scroll"]<=bounds["width"]+1, bounds
    # Deliberately labeled fake test data in local preview, never used on production.
    items[:]=[dict(i,comment="[EJEMPLO FICTICIO] "+i["comment"]) for i in fixture["items"]]
    page.reload(wait_until="domcontentloaded")
    page.wait_for_function("document.getElementById('rv-count').textContent.includes('15 opiniones')")
    assert "EJEMPLO FICTICIO" in page.locator("#rv-cards").inner_text()
    mode[0]="offline";page.reload(wait_until="domcontentloaded")
    page.wait_for_function("document.getElementById('rv-status').textContent.includes('Podés reservar')")
    assert page.locator("#servicios").is_visible()
    assert not errors,errors
    print("PASS client mobile",width,"empty, demo, invite, submit, outage, no JS errors")
    context.close()

def owner_test(browser,device,width):
    context=browser.new_context(**{**device,"viewport":{"width":width,"height":850},"reduced_motion":"reduce","timezone_id":"America/Argentina/Buenos_Aires"})
    page=context.new_page();errors=[];calls=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    fake_id="a1a11111-1111-4111-8111-111111111111"
    turn=dict(id=fake_id,barber=barbers[0]["id"],service="corte",service_name="Corte Clásico",price=20000,duration=40,day=today,start=600,customer="DEMO",phone="0000000",status="done",version=1,expires=0,paid=20000,created=1,commission=50)
    session=dict(role="owner",id=None,name="Dueño")
    def mock(route):
        r=route.request;u=urlparse(r.url);path=u.path
        if u.hostname!="fixture.example":return route.abort()
        if path=="/":return route.fulfill(content_type="text/html",body=owner_html)
        if path=="/api/session":return route.fulfill(json={"session":session})
        if path=="/api/public":return route.fulfill(json=dict(services=services,barbers=barbers,today=today,maxDate=future,payments=dict(enabled=False)))
        if path=="/api/dashboard":return route.fulfill(json=dict(session=session,barbers=barbers,services=services,turns=[turn],attendance=[],shiftsToday=[],currentTurns=[turn],mpAlerts=[],today=today,**{"from":today},to=today,updated=100,minute=1000))
        if path=="/api/reviews/owner":return route.fulfill(json=payload([]))
        if path=="/api/reviews/issue":
            calls.append(r.post_data_json);return route.fulfill(status=201,json={"ok":True,"link":"https://fixture.example/#opinar="+code})
        if path.startswith("/api/"):return route.fulfill(json={})
        return route.fulfill(status=204)
    page.route("**/*",mock);page.route_web_socket("**/api/live",lambda w:w.on_message(lambda m:w.send("pong") if m=="ping" else None))
    page.on("dialog",lambda d:d.accept())
    page.goto("https://fixture.example/",wait_until="domcontentloaded")
    page.locator("[data-review-link]").wait_for(timeout=9000)
    page.locator("[data-review-link]").click()
    page.locator("#owner-review-link").wait_for()
    assert page.locator("#owner-review-link").input_value().endswith(code)
    assert calls==[{"id":fake_id,"confirmedReal":True}]
    bounds=page.locator("#owner-review-box").evaluate("(e)=>({left:e.getBoundingClientRect().left,right:e.getBoundingClientRect().right,scroll:e.scrollWidth,width:e.clientWidth})")
    assert bounds["left"]>=-1 and bounds["right"]<=width+1 and bounds["scroll"]<=bounds["width"]+1,bounds
    assert not errors,errors
    print("PASS owner mobile",width,"authenticated done appointment, invite, no overflow/errors")
    context.close()

with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH","/usr/bin/chromium"),args=["--no-sandbox"])
    for dev,width in [("iPhone 13",320),("iPhone 13",390),("Pixel 7",412)]:
        client_test(browser,p.devices[dev],width)
        owner_test(browser,p.devices[dev],width)
    browser.close()
