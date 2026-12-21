(function(){var b=document.querySelector('.nav-burger'),n=document.querySelector('nav');if(!b||!n)return;
function set(o){document.body.classList.toggle('menu-open',o);b.setAttribute('aria-expanded',o);document.documentElement.style.setProperty('--nav-h',n.getBoundingClientRect().bottom+'px')}
b.addEventListener('click',function(){set(!document.body.classList.contains('menu-open'))});
document.querySelectorAll('.nav-links a').forEach(function(a){a.addEventListener('click',function(){set(false)})});
window.addEventListener('resize',function(){if(innerWidth>1180)set(false)});})();
