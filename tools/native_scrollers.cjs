/* Register actual upstream lifecycle callbacks on real DOM custom elements.
   The scroll engine and module transport are service boundaries. */
const vm=require('node:vm');
function install(f,{deferred=false}={}){
 const errors=[],listeners=new Set(),pending=[];let release;
 const imported=deferred?new Promise(resolve=>release=resolve):Promise.resolve({});
 const listener=event=>{errors.push(event.message);event.preventDefault();};f.w.addEventListener('error',listener);
 vm.runInContext(require('./native_dispatch.cjs').browserBundle(),f.context);
 const components=f.w.VelvetfinNativeTest.createScrollComponents({
  ScrollerFactory:class{constructor(element){this.element=element;}init(){}reload(){}destroy(){listeners.clear();}getScrollFrame(){return this.element;}getScrollEventName(){return 'scroll';}getScrollSlider(){return this.element.querySelector('.scrollSlider');}getScrollPosition(){return 0;}getScrollSize(){return 1000;}},
  layoutManager:{desktop:true,tv:false},inputManager:{on(){},off(){}},focusManager:{},browser:{},hasFinePointer:()=>true,loadNativeModule:()=>{pending.push(1);return imported;},globalize:{translate:key=>key,getIsElementRTL:()=>false},scrollerItemSlideIntoView(){}
 });
 for(const [name,prototype] of Object.entries(components)){
  class NativeComponent extends f.w.HTMLDivElement{
   connectedCallback(){if(!this._testCreated){this._testCreated=true;this.createdCallback?.();}this.attachedCallback?.();}
   disconnectedCallback(){this.detachedCallback?.();}
  }
  for(const key of Object.getOwnPropertyNames(prototype))Object.defineProperty(NativeComponent.prototype,key,Object.getOwnPropertyDescriptor(prototype,key));
  f.w.customElements.define(name,NativeComponent,{extends:'div'});
 }
 return {errors,pending,release:()=>release?.({}),stop:()=>f.w.removeEventListener('error',listener)};
}
module.exports={install};
