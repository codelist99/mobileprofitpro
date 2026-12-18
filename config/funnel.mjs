export const funnel={
  frontEnd:{
    standard:{productId:'638877',name:'Mobile Profit Pro',amount:37,currency:'USD',route:'/approved-mpp'},
    discount:{productId:'638888',name:'Mobile Profit Pro — Special Offer',amount:27,currency:'USD',route:'/approved-27-mpp'},
    firstUpsell:'/upgrade1-mpp1'
  },
  offers:{
    '/upgrade1-mpp1':{
      key:'mpp-upgrade-97',productId:'638893',name:'Mobile Profit Pro Upgrade',amount:97,currency:'USD',
      accept:'/ecash-mpp1',decline:'/upgrade2-mpp1'
    },
    '/upgrade2-mpp1':{
      key:'mpp-upgrade-79',productId:'638896',name:'Mobile Profit Pro Upgrade — Special Offer',amount:79,currency:'USD',
      accept:'/ecash-mpp1',decline:'/ecash-mpp1'
    },
    '/ecash-mpp1':{
      key:'ecash-generator-147',productId:'638899',name:'E-Cash Generator',amount:147,currency:'USD',
      accept:'/iiebooks1',decline:'/ecash-mpp3'
    },
    '/ecash-mpp3':{
      key:'ecash-generator-110',productId:'638900',name:'E-Cash Generator — Special Offer',amount:110,currency:'USD',
      accept:'/iiebooks1',decline:'/iiebooks1'
    },
    '/iiebooks1':{
      key:'infinite-income-ebooks-29',productId:'638902',name:'Infinite Income Ebooks',amount:29,currency:'USD',
      accept:'/thank-you',decline:'/thank-you'
    }
  }
};

