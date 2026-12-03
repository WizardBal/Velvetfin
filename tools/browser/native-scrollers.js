/* Real upstream custom-element lifecycle, with the scroll engine/module transport
   as explicit boundaries. Browser attachment/detachment is real. */
(function () {
    const query=new URLSearchParams(location.search),errors=[];
    window.nativeScrollerErrors=errors;
    window.addEventListener('error',event=>{errors.push(event.message);});
    let release;
    const imports=query.has('scrollerDelay')?new Promise(resolve=>{release=resolve;}):Promise.resolve({});
    window.releaseScrollerImports=()=>release?.({});
    const components=VelvetfinNativeTest.createScrollComponents({
        ScrollerFactory:class {
            constructor(element){this.element=element;}init(){}reload(){}destroy(){}
            getScrollFrame(){return this.element;}getScrollEventName(){return 'scroll';}
            getScrollSlider(){return this.element.querySelector('.scrollSlider');}
            getScrollPosition(){return 0;}getScrollSize(){return 1000;}
            toStart(){this.getScrollSlider().style.transform='translateX(-350px)';}
        },
        layoutManager:{desktop:document.documentElement.classList.contains('layout-desktop'),tv:document.documentElement.classList.contains('layout-tv')},
        inputManager:{on(){},off(){}},focusManager:{},browser:{},hasFinePointer:()=>true,
        loadNativeModule:()=>imports,globalize:{translate:key=>key,getIsElementRTL:()=>false},scrollerItemSlideIntoView(){}
    });
    // Match the upstream registration API and its bundled webcomponents.js
    // 0.7.24 polyfill. Safari/WebKit does not upgrade V1 customized built-ins.
    window.nativeScrollersReady=window.CustomElements.ready?Promise.resolve():new Promise(resolve=>document.addEventListener('WebComponentsReady',resolve,{once:true}));
    for(const [name,prototype] of Object.entries(components)){
        document.registerElement(name,{prototype:prototype,extends:'div'});
    }
})();
